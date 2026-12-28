import { useCallback, useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track, type RemoteTrack } from 'livekit-client';
import { safeReadJson } from '../lib/safeJson';

export type WebRtcRole = 'patient' | 'staff';
export type WebRtcMicHint = 'none' | 'iframe' | 'permission' | 'no_device' | 'busy' | 'unsupported';
export type WebRtcTransportMode = 'livekit' | 'p2p' | null;

interface LiveKitTokenResponse {
  configured?: boolean;
  mode?: string;
  token?: string;
  url?: string;
  roomName?: string;
  error?: string;
}

interface SignalEntry {
  seq: number;
  callId: string;
  fromRole: WebRtcRole;
  signalType: 'offer' | 'answer' | 'ice' | 'hangup';
  payload: unknown;
  ts: number;
}

interface SignalPollResponse {
  ok?: boolean;
  latestSeq?: number;
  signals?: SignalEntry[];
}

const P2P_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export function useHumanWebRtcCall(
  callId: string | undefined,
  role: WebRtcRole,
  authToken?: string
) {
  const [status, setStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [muted, setMuted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [micBlockedHint, setMicBlockedHint] = useState<WebRtcMicHint>('none');
  const [participantCount, setParticipantCount] = useState(0);
  const [roomName, setRoomName] = useState<string | null>(null);
  const [transportMode, setTransportMode] = useState<WebRtcTransportMode>(null);

  const isInIframe = (() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const roomRef = useRef<Room | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const lastSeqRef = useRef<number>(0);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const attachedPrimaryTrackRef = useRef<RemoteTrack | null>(null);
  const extraAudioElsRef = useRef<Map<string, HTMLMediaElement>>(new Map());
  const attemptSeqRef = useRef(0);
  const callIdRef = useRef(callId);
  const roleRef = useRef(role);
  const authTokenRef = useRef(authToken);
  const transportModeRef = useRef<WebRtcTransportMode>(null);

  useEffect(() => {
    roleRef.current = role;
  }, [role]);

  useEffect(() => {
    authTokenRef.current = authToken;
  }, [authToken]);

  const buildAuthHeaders = useCallback(
    (activeRole: WebRtcRole, activeToken: string): Record<string, string> => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (activeRole === 'patient') {
        headers['x-role'] = 'patient';
        headers['x-patient-session'] = activeToken;
      } else {
        headers.Authorization = `Bearer ${activeToken}`;
      }
      return headers;
    },
    []
  );

  const detachAllRemoteAudio = useCallback(() => {
    if (attachedPrimaryTrackRef.current && remoteAudioRef.current) {
      try {
        attachedPrimaryTrackRef.current.detach(remoteAudioRef.current);
      } catch {
        // ignore detach error
      }
      attachedPrimaryTrackRef.current = null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
    extraAudioElsRef.current.forEach((el) => {
      try {
        el.remove();
      } catch {
        // ignore removal error
      }
    });
    extraAudioElsRef.current.clear();
  }, []);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const cleanupRoom = useCallback(
    (preserveError = false, notifyHangup = false) => {
      const activeCallId = callIdRef.current;
      const activeRole = roleRef.current;
      const activeToken = authTokenRef.current;
      const wasP2p = transportModeRef.current === 'p2p' && Boolean(pcRef.current);

      if (notifyHangup && wasP2p && activeCallId && activeToken) {
        void fetch('/api/webrtc/signal', {
          method: 'POST',
          headers: buildAuthHeaders(activeRole, activeToken),
          body: JSON.stringify({
            callId: activeCallId,
            fromRole: activeRole,
            signalType: 'hangup',
            payload: {},
          }),
        }).catch(() => {});
      }

      attemptSeqRef.current += 1;
      stopPolling();
      pendingIceRef.current = [];
      lastSeqRef.current = 0;

      const activeRoom = roomRef.current;
      roomRef.current = null;
      if (activeRoom) {
        try {
          activeRoom.removeAllListeners();
          void activeRoom.disconnect(true);
        } catch {
          // ignore disconnect error
        }
      }

      const activePc = pcRef.current;
      pcRef.current = null;
      if (activePc) {
        try {
          activePc.onicecandidate = null;
          activePc.ontrack = null;
          activePc.onconnectionstatechange = null;
          activePc.close();
        } catch {
          // ignore close error
        }
      }

      const activeStream = localStreamRef.current;
      localStreamRef.current = null;
      if (activeStream) {
        activeStream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // ignore stop error
          }
        });
      }

      detachAllRemoteAudio();
      transportModeRef.current = null;
      setTransportMode(null);
      setParticipantCount(0);
      setRoomName(null);
      setMuted(false);
      if (!preserveError) {
        setStatus('idle');
      }
    },
    [buildAuthHeaders, detachAllRemoteAudio, stopPolling]
  );

  // Disconnect cleanly if caller switches to a different callId or unmounts
  useEffect(() => {
    const prevCallId = callIdRef.current;
    callIdRef.current = callId;
    if (prevCallId && prevCallId !== callId && (roomRef.current || pcRef.current)) {
      cleanupRoom();
    }
  }, [callId, cleanupRoom]);

  useEffect(() => {
    return () => {
      cleanupRoom();
    };
  }, [cleanupRoom]);

  const classifyMicError = useCallback(
    (err: unknown): { hint: WebRtcMicHint; message: string } => {
      const name = err instanceof Error ? err.name : '';
      const rawMsg = err instanceof Error ? err.message : '';
      const lower = rawMsg.toLowerCase();

      if (
        name === 'NotAllowedError' ||
        name === 'PermissionDeniedError' ||
        name === 'SecurityError' ||
        lower.includes('permission') ||
        lower.includes('not allowed')
      ) {
        return {
          hint: isInIframe ? 'iframe' : 'permission',
          message: isInIframe
            ? 'Microphone is blocked inside this embedded preview. Open in a new tab or accept in Live Text Chat.'
            : 'Microphone permission is blocked. Allow Microphone in your browser settings or accept in Live Text Chat.',
        };
      }
      if (
        name === 'NotFoundError' ||
        name === 'DevicesNotFoundError' ||
        lower.includes('not found') ||
        lower.includes('requested device')
      ) {
        return {
          hint: 'no_device',
          message: 'No microphone detected on this device. Connect a mic or use Live Text Chat below.',
        };
      }
      if (name === 'NotReadableError' || name === 'TrackStartError' || lower.includes('in use')) {
        return {
          hint: 'busy',
          message: 'Your microphone is in use by another app or tab. Close it and retry.',
        };
      }
      return {
        hint: 'none',
        message: rawMsg || 'Unable to connect to live voice room.',
      };
    },
    [isInIframe]
  );

  const attachRemoteAudioTrack = useCallback((track: RemoteTrack) => {
    if (track.kind !== Track.Kind.Audio) return;
    if (remoteAudioRef.current && !attachedPrimaryTrackRef.current) {
      attachedPrimaryTrackRef.current = track;
      track.attach(remoteAudioRef.current);
      remoteAudioRef.current.autoplay = true;
      void remoteAudioRef.current.play().catch(() => {
        // browser autoplay already unlocked by click gesture
      });
      return;
    }
    const trackSid = track.sid || `${Date.now()}-${Math.random()}`;
    if (extraAudioElsRef.current.has(trackSid)) return;
    const el = track.attach();
    el.autoplay = true;
    el.className = 'hidden';
    document.body.appendChild(el);
    extraAudioElsRef.current.set(trackSid, el);
  }, []);

  const detachRemoteAudioTrack = useCallback((track: RemoteTrack) => {
    if (track.kind !== Track.Kind.Audio) return;
    if (attachedPrimaryTrackRef.current === track && remoteAudioRef.current) {
      try {
        track.detach(remoteAudioRef.current);
      } catch {
        // ignore
      }
      attachedPrimaryTrackRef.current = null;
    }
    const trackSid = track.sid;
    if (trackSid && extraAudioElsRef.current.has(trackSid)) {
      const el = extraAudioElsRef.current.get(trackSid);
      try {
        if (el) {
          track.detach(el);
          el.remove();
        }
      } catch {
        // ignore
      }
      extraAudioElsRef.current.delete(trackSid);
    } else {
      try {
        track.detach().forEach((el) => el.remove());
      } catch {
        // ignore
      }
    }
  }, []);

  const sendP2pSignal = useCallback(
    async (
      activeCallId: string,
      activeRole: WebRtcRole,
      activeToken: string,
      signalType: 'offer' | 'answer' | 'ice' | 'hangup',
      payload: unknown
    ) => {
      await fetch('/api/webrtc/signal', {
        method: 'POST',
        headers: buildAuthHeaders(activeRole, activeToken),
        body: JSON.stringify({ callId: activeCallId, fromRole: activeRole, signalType, payload }),
      }).catch(() => {});
    },
    [buildAuthHeaders]
  );

  const startP2pWebRtc = useCallback(
    async (
      activeCallId: string,
      activeRole: WebRtcRole,
      activeToken: string,
      mySeq: number
    ): Promise<boolean> => {
      let localStream: MediaStream;
      try {
        localStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            autoGainControl: true,
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
      } catch (micErr) {
        const classified = classifyMicError(micErr);
        setMicBlockedHint(classified.hint);
        throw new Error(classified.message);
      }

      if (mySeq !== attemptSeqRef.current) {
        localStream.getTracks().forEach((t) => t.stop());
        return false;
      }

      localStreamRef.current = localStream;
      const pc = new RTCPeerConnection({ iceServers: P2P_ICE_SERVERS });
      pcRef.current = pc;
      transportModeRef.current = 'p2p';
      setTransportMode('p2p');
      setRoomName(`p2p-${activeCallId.slice(0, 12)}`);

      localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

      pc.ontrack = (event) => {
        const remoteStream = event.streams[0] || new MediaStream([event.track]);
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = remoteStream;
          remoteAudioRef.current.autoplay = true;
          void remoteAudioRef.current.play().catch(() => {});
        }
        setParticipantCount(1);
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void sendP2pSignal(activeCallId, activeRole, activeToken, 'ice', event.candidate.toJSON());
        }
      };

      pc.onconnectionstatechange = () => {
        if (pcRef.current !== pc) return;
        if (pc.connectionState === 'connected') {
          setParticipantCount(1);
          setStatus('connected');
        } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
          setParticipantCount(0);
        } else if (pc.connectionState === 'failed') {
          setParticipantCount(0);
          setErrorMsg('Direct voice connection dropped. You can retry voice or continue in Live Text Chat.');
        }
      };

      const flushPendingIce = async () => {
        while (pendingIceRef.current.length > 0 && pc.remoteDescription) {
          const candidate = pendingIceRef.current.shift();
          if (candidate) {
            await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
          }
        }
      };

      const handleIncomingSignals = async (signals: SignalEntry[]) => {
        for (const sig of signals) {
          if (sig.seq > lastSeqRef.current) {
            lastSeqRef.current = sig.seq;
          }
          if (pcRef.current !== pc) return;
          if (sig.signalType === 'hangup') {
            cleanupRoom();
            return;
          }
          if (sig.signalType === 'offer' && activeRole === 'patient' && sig.payload) {
            await pc.setRemoteDescription(new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit));
            await flushPendingIce();
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await sendP2pSignal(activeCallId, activeRole, activeToken, 'answer', pc.localDescription);
            setParticipantCount(1);
          } else if (sig.signalType === 'answer' && activeRole === 'staff' && sig.payload) {
            if (pc.signalingState === 'have-local-offer') {
              await pc.setRemoteDescription(new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit));
              await flushPendingIce();
              setParticipantCount(1);
            }
          } else if (sig.signalType === 'ice' && sig.payload) {
            const ice = sig.payload as RTCIceCandidateInit;
            if (pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
            } else {
              pendingIceRef.current.push(ice);
            }
          }
        }
      };

      const pollSignals = async () => {
        if (mySeq !== attemptSeqRef.current || pcRef.current !== pc) return;
        const headers: Record<string, string> = {};
        if (activeRole === 'patient') {
          headers['x-role'] = 'patient';
          headers['x-patient-session'] = activeToken;
        } else {
          headers.Authorization = `Bearer ${activeToken}`;
        }
        const res = await fetch(
          `/api/webrtc/signal?callId=${encodeURIComponent(activeCallId)}&role=${activeRole}&since=${lastSeqRef.current}`,
          { headers }
        ).catch(() => null);
        if (!res || !res.ok) return;
        const data = await safeReadJson<SignalPollResponse>(res);
        if (!data?.signals || data.signals.length === 0) return;
        await handleIncomingSignals(data.signals).catch(() => {});
      };

      // Staff initiates offer; patient waits and answers seamlessly (eliminates SDP glare)
      if (activeRole === 'staff') {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await sendP2pSignal(activeCallId, activeRole, activeToken, 'offer', pc.localDescription);
      } else {
        await pollSignals();
      }

      if (mySeq !== attemptSeqRef.current) return false;
      pollTimerRef.current = window.setInterval(() => {
        void pollSignals();
      }, 750);

      setMuted(false);
      setMicBlockedHint('none');
      setStatus('connected');
      return true;
    },
    [classifyMicError, cleanupRoom, sendP2pSignal]
  );

  const joinCall = useCallback(async (): Promise<boolean> => {
    const activeCallId = callIdRef.current;
    const activeRole = roleRef.current;
    const activeToken = authTokenRef.current;

    if (!activeCallId) return false;
    if (!activeToken) {
      setStatus('error');
      setErrorMsg(
        activeRole === 'staff'
          ? 'Please sign in as hospital staff to join the live voice call.'
          : 'Your private call session expired. Please refresh or start a new call.'
      );
      return false;
    }

    if (typeof navigator !== 'undefined' && !navigator.mediaDevices?.getUserMedia) {
      setMicBlockedHint('unsupported');
      setStatus('error');
      setErrorMsg(
        'Browser microphone API is unavailable. Open CareDesk in Chrome or Edge over HTTPS, or continue in Live Text Chat.'
      );
      return false;
    }

    if (roomRef.current && roomRef.current.state === 'connected') return true;
    if (pcRef.current && pcRef.current.connectionState !== 'closed' && pcRef.current.connectionState !== 'failed') {
      return true;
    }

    cleanupRoom();
    const mySeq = ++attemptSeqRef.current;
    setErrorMsg(null);
    setMicBlockedHint('none');
    setStatus('connecting');

    try {
      const res = await fetch('/api/livekit/token', {
        method: 'POST',
        headers: buildAuthHeaders(activeRole, activeToken),
        body: JSON.stringify({ callId: activeCallId, role: activeRole }),
      });
      const data = await safeReadJson<LiveKitTokenResponse>(res);
      if (mySeq !== attemptSeqRef.current) return false;

      // Seamless built-in Direct Peer-to-Peer WebRTC fallback whenever LiveKit Cloud is not configured
      if (!data?.configured || !data.token || !data.url) {
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          throw new Error(data?.error || `Unable to join live voice room (HTTP ${res.status}).`);
        }
        return await startP2pWebRtc(activeCallId, activeRole, activeToken, mySeq);
      }

      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        audioCaptureDefaults: {
          autoGainControl: true,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      roomRef.current = room;
      transportModeRef.current = 'livekit';
      setTransportMode('livekit');

      const syncParticipantCount = () => {
        if (roomRef.current === room) {
          setParticipantCount(room.remoteParticipants.size);
        }
      };

      room.on(RoomEvent.ParticipantConnected, syncParticipantCount);
      room.on(RoomEvent.ParticipantDisconnected, syncParticipantCount);
      room.on(RoomEvent.TrackSubscribed, (track) => {
        attachRemoteAudioTrack(track);
        syncParticipantCount();
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        detachRemoteAudioTrack(track);
        syncParticipantCount();
      });
      room.on(RoomEvent.Disconnected, () => {
        if (roomRef.current === room) {
          roomRef.current = null;
          detachAllRemoteAudio();
          transportModeRef.current = null;
          setTransportMode(null);
          setParticipantCount(0);
          setRoomName(null);
          setMuted(false);
          setStatus('idle');
        }
      });

      await room.connect(data.url, data.token);
      if (mySeq !== attemptSeqRef.current) {
        void room.disconnect(true);
        return false;
      }

      room.remoteParticipants.forEach((participant) => {
        participant.audioTrackPublications.forEach((pub) => {
          if (pub.track) {
            attachRemoteAudioTrack(pub.track);
          }
        });
      });

      try {
        await room.localParticipant.setMicrophoneEnabled(true);
        setMuted(false);
        setMicBlockedHint('none');
      } catch (micErr) {
        const classified = classifyMicError(micErr);
        setMicBlockedHint(classified.hint);
        throw new Error(classified.message);
      }

      if (mySeq !== attemptSeqRef.current) {
        void room.disconnect(true);
        return false;
      }

      setRoomName(data.roomName ?? null);
      setParticipantCount(room.remoteParticipants.size);
      setStatus('connected');
      return true;
    } catch (err) {
      if (mySeq !== attemptSeqRef.current) return false;
      const classified = classifyMicError(err);
      if (classified.hint !== 'none') {
        setMicBlockedHint(classified.hint);
      }
      cleanupRoom(true);
      setStatus('error');
      setErrorMsg(classified.message);
      return false;
    }
  }, [
    attachRemoteAudioTrack,
    buildAuthHeaders,
    classifyMicError,
    cleanupRoom,
    detachAllRemoteAudio,
    detachRemoteAudioTrack,
    startP2pWebRtc,
  ]);

  const startCall = useCallback(async (): Promise<boolean> => {
    return joinCall();
  }, [joinCall]);

  const answerCall = useCallback(async (): Promise<boolean> => {
    return joinCall();
  }, [joinCall]);

  const toggleMute = useCallback(() => {
    const nextMuted = !muted;
    if (roomRef.current) {
      setMuted(nextMuted);
      void roomRef.current.localParticipant.setMicrophoneEnabled(!nextMuted).catch(() => {
        setMuted(!nextMuted);
      });
      return;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted;
      });
      setMuted(nextMuted);
    }
  }, [muted]);

  const hangup = useCallback(() => {
    setErrorMsg(null);
    setMicBlockedHint('none');
    cleanupRoom(false, true);
  }, [cleanupRoom]);

  return {
    status,
    muted,
    errorMsg,
    micBlockedHint,
    isInIframe,
    participantCount,
    roomName,
    transportMode,
    remoteAudioRef,
    startCall,
    answerCall,
    toggleMute,
    hangup,
  };
}
