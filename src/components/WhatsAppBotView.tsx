import React, { useEffect, useState } from 'react';
import { safeReadJson, parseApiJson } from '../lib/safeJson';
import {
  CheckCircle2,
  AlertCircle,
  MessageSquare,
  Send,
  ShieldCheck,
  ExternalLink,
  RefreshCw,
  Trash2,
  ArchiveRestore,
  RotateCcw,
} from 'lucide-react';
import type { WhatsAppChatMessage, WhatsAppIntegrationStatus } from '../types/caredesk';

interface WhatsAppBotViewProps {
  messages: WhatsAppChatMessage[];
  deletedMessages?: WhatsAppChatMessage[];
  onRefreshState: () => Promise<void>;
  onDeleteMessage?: (msgId: string) => Promise<void>;
  onRestoreMessage?: (msgId: string) => Promise<void>;
  staffToken?: string;
}

export const WhatsAppBotView: React.FC<WhatsAppBotViewProps> = ({
  messages,
  deletedMessages = [],
  onRefreshState,
  onDeleteMessage,
  onRestoreMessage,
  staffToken,
}) => {
  const [showBin, setShowBin] = useState(false);
  const [binBusyId, setBinBusyId] = useState<string | null>(null);
  const [status, setStatus] = useState<WhatsAppIntegrationStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [toPhone, setToPhone] = useState('');
  const [outboundText, setOutboundText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const fetchStatus = async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/whatsapp/status');
      if (res.ok) {
        const data = await safeReadJson<WhatsAppIntegrationStatus>(res);
        if (data) setStatus(data);
      }
    } catch (err) {
      // Gracefully handle network hiccups or dev server restarts
      console.warn('Could not fetch WhatsApp integration status:', err);
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoadingStatus(true);
      try {
        const res = await fetch('/api/whatsapp/status');
        if (active && res.ok) {
          const data = await safeReadJson<WhatsAppIntegrationStatus>(res);
          if (data) setStatus(data);
        }
      } catch (err) {
        if (active) {
          console.warn('Could not fetch WhatsApp integration status on mount:', err);
        }
      } finally {
        if (active) {
          setLoadingStatus(false);
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toPhone.trim() || !outboundText.trim() || sending) return;
    setSending(true);
    setSendFeedback(null);
    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(staffToken ? { Authorization: `Bearer ${staffToken}` } : {}),
        },
        body: JSON.stringify({
          toPhone: toPhone.trim(),
          message: outboundText.trim(),
        }),
      });
      const data = await parseApiJson<{
        ok?: boolean;
        error?: string;
        metaMessageId?: string;
      }>(res, 'Could not dispatch message via Meta WhatsApp Cloud API.');
      if (!res.ok || !data.ok) {
        setSendFeedback({
          tone: 'err',
          text: data.error || 'Could not dispatch message via Meta WhatsApp Cloud API.',
        });
      } else {
        setSendFeedback({
          tone: 'ok',
          text: `Sent live via Meta Cloud API (${data.metaMessageId || 'confirmed'}).`,
        });
        setOutboundText('');
      }
      await onRefreshState();
    } catch (err) {
      setSendFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Network error sending WhatsApp message.',
      });
    } finally {
      setSending(false);
    }
  };

  const configChecks = status
    ? [
        { label: 'WHATSAPP_ACCESS_TOKEN', ok: status.accessTokenConfigured },
        { label: 'WHATSAPP_PHONE_NUMBER_ID', ok: status.phoneNumberIdConfigured },
        { label: 'WHATSAPP_VERIFY_TOKEN', ok: status.verifyTokenConfigured },
        { label: 'WHATSAPP_APP_SECRET (HMAC)', ok: status.appSecretConfigured },
      ]
    : [];

  return (
    <div className="flex flex-col h-full">
      <header className="px-6 py-4 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-base font-semibold text-[#F1F5F9]">
            WhatsApp Bot (Meta Cloud API)
          </h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Real two-way WhatsApp Business webhook sharing the exact same patient state &amp; AI engine as live voice calls
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void fetchStatus();
            void onRefreshState();
          }}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141B24] hover:bg-[#1E293B] border border-[#334155] text-xs font-semibold text-[#E2E8F0] transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          <span>Refresh Status</span>
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left: Connection Status & Live Composer */}
          <div className="xl:col-span-5 space-y-5">
            <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#14B8A6]" />
                  <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                    Cloud API Connection
                  </h2>
                </div>
                <span
                  className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md border ${
                    status?.configured
                      ? 'bg-[#0C261D] border-[#10B981]/40 text-[#34D399]'
                      : 'bg-[#281E10] border-[#F59E0B]/40 text-[#FDE68A]'
                  }`}
                >
                  {status?.configured ? 'Live Connected' : 'Setup Needed'}
                </span>
              </div>

              <div className="rounded-lg bg-[#0D1219] border border-[#1E293B] p-3 space-y-1">
                <div className="text-[11px] text-[#64748B]">Webhook Callback Path</div>
                <div className="font-mono-tabular text-xs text-[#5EEAD4]">
                  {status?.webhookPath ?? '/api/whatsapp/webhook'} ({status?.graphVersion ?? 'v21.0'})
                </div>
              </div>

              <div className="space-y-2">
                {configChecks.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-[#0D1219] border border-[#1E293B]"
                  >
                    <span className="font-mono-tabular text-[11px] text-[#CBD5E1]">
                      {item.label}
                    </span>
                    {item.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-[#FBBF24] shrink-0" />
                    )}
                  </div>
                ))}
              </div>

              <div className="rounded-lg bg-[#0D1219] border border-[#1E293B] p-3.5 text-xs text-[#94A3B8] space-y-2">
                <div className="font-semibold text-[#E2E8F0]">Connect your live WhatsApp number:</div>
                <ol className="list-decimal list-inside space-y-1 text-[11px] leading-relaxed">
                  <li>Open Meta for Developers, add WhatsApp to an app, and copy the Test Phone Number ID &amp; Token.</li>
                  <li>Add the 4 environment variables above into your server <span className="font-mono-tabular text-[#E2E8F0]">.env</span> or Render dashboard.</li>
                  <li>Set Webhook URL to <span className="font-mono-tabular text-[#5EEAD4]">&lt;APP_URL&gt;/api/whatsapp/webhook</span> and subscribe to <span className="font-mono-tabular text-[#E2E8F0]">messages</span>.</li>
                </ol>
                <a
                  href="https://developers.facebook.com/apps/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#38BDF8] hover:underline pt-1"
                >
                  <span>Meta Developers Console</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </section>

            {/* Real Outbound Message Form */}
            <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Send className="w-4 h-4 text-[#34D399]" />
                <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                  Send Direct WhatsApp Message
                </h2>
              </div>

              <form onSubmit={(e) => void handleSend(e)} className="space-y-3">
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#94A3B8]">
                    Recipient WhatsApp Number (with country code, e.g. 919876543210)
                  </label>
                  <input
                    type="text"
                    required
                    value={toPhone}
                    onChange={(e) => setToPhone(e.target.value)}
                    placeholder="91XXXXXXXXXX"
                    className="w-full bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3 py-2 font-mono-tabular text-xs text-[#F1F5F9] outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#94A3B8]">Message</label>
                  <textarea
                    rows={3}
                    required
                    value={outboundText}
                    onChange={(e) => setOutboundText(e.target.value)}
                    placeholder="Namaste! Reply with your health concern or preferred OPD slot..."
                    className="w-full bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3 py-2 text-xs text-[#F1F5F9] outline-none resize-none"
                  />
                </div>

                {sendFeedback && (
                  <div
                    className={`text-xs px-3 py-2 rounded-lg border ${
                      sendFeedback.tone === 'ok'
                        ? 'bg-[#0C261D] border-[#10B981]/40 text-[#34D399]'
                        : 'bg-[#2A1215] border-[#EF4444]/40 text-[#FCA5A5]'
                    }`}
                  >
                    {sendFeedback.text}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={sending}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sending ? 'Sending via Meta API...' : 'Send via WhatsApp Cloud API'}</span>
                </button>
              </form>
            </section>
          </div>

          {/* Right: Live Inbound & Outbound Webhook Message Log + Restored Bin */}
          <section className="xl:col-span-7 rounded-xl bg-[#111720] border border-[#1E293B] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#1E293B] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#34D399]" />
                <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                  {showBin ? 'Restored Bin · WhatsApp Messages' : 'Live WhatsApp Webhook Feed'}
                </h2>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <span className="font-mono-tabular text-[11px] text-[#94A3B8]">
                  {showBin ? `${deletedMessages.length} deleted` : `${messages.length} messages`}
                </span>
                <button
                  type="button"
                  onClick={() => setShowBin((v) => !v)}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    showBin
                      ? 'bg-[#0F292E] border-[#14B8A6]/45 text-[#5EEAD4]'
                      : 'bg-[#0D1219] hover:bg-[#141B24] border-[#334155] text-[#CBD5E1]'
                  }`}
                >
                  <ArchiveRestore className="w-3.5 h-3.5" />
                  <span>
                    {showBin ? 'Back to Feed' : `Restored Bin (${deletedMessages.length})`}
                  </span>
                </button>
              </div>
            </div>

            {showBin ? (
              deletedMessages.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <ArchiveRestore className="w-8 h-8 text-[#334155] mx-auto" />
                  <div className="text-sm font-semibold text-[#CBD5E1]">
                    Restored Bin is empty
                  </div>
                  <p className="text-xs text-[#64748B] max-w-sm mx-auto">
                    Deleted WhatsApp messages stay safely here for recovery — items inside Restored Bin cannot be permanently deleted.
                  </p>
                </div>
              ) : (
                <div className="p-5 space-y-3 max-h-[600px] overflow-y-auto">
                  {deletedMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className="p-3.5 rounded-xl border border-[#263244] bg-[#0D1219] space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#CBD5E1]">
                            {msg.direction === 'outbound' ? 'CareDesk WhatsApp Bot' : msg.patientName}
                          </span>
                          <span className="font-mono-tabular text-[#64748B]">
                            {msg.fromPhoneMasked}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono-tabular text-[#64748B]">{msg.timestamp}</span>
                          {onRestoreMessage && (
                            <button
                              type="button"
                              disabled={binBusyId === msg.id}
                              onClick={async () => {
                                setBinBusyId(msg.id);
                                try {
                                  await onRestoreMessage(msg.id);
                                } finally {
                                  setBinBusyId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0F292E] hover:bg-[#13383F] border border-[#14B8A6]/45 text-[11px] font-semibold text-[#5EEAD4] cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{binBusyId === msg.id ? 'Restoring...' : 'Restore'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-[#94A3B8] leading-relaxed">{msg.text}</p>
                    </div>
                  ))}
                </div>
              )
            ) : messages.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <MessageSquare className="w-8 h-8 text-[#334155] mx-auto" />
                <div className="text-sm font-semibold text-[#CBD5E1]">
                  No WhatsApp messages received yet
                </div>
                <p className="text-xs text-[#64748B] max-w-sm mx-auto">
                  Once Meta sends a message to <span className="font-mono-tabular text-[#94A3B8]">/api/whatsapp/webhook</span> (or you dispatch one from this desk), the real thread appears here live and syncs with Voice Calls.
                </p>
              </div>
            ) : (
              <div className="p-5 space-y-3 max-h-[600px] overflow-y-auto">
                {messages.map((msg) => {
                  const isOutbound = msg.direction === 'outbound';
                  return (
                    <div
                      key={msg.id}
                      className={`p-3.5 rounded-xl border space-y-1.5 ${
                        isOutbound
                          ? 'bg-[#0E292D] border-[#14B8A6]/35'
                          : 'bg-[#171F2A] border-[#263244]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#F1F5F9]">
                            {isOutbound ? 'CareDesk WhatsApp Bot' : msg.patientName}
                          </span>
                          <span className="font-mono-tabular text-[#94A3B8]">
                            {msg.fromPhoneMasked}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono-tabular px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              msg.deliveryStatus === 'sent'
                                ? 'bg-[#0C261D] text-[#34D399]'
                                : msg.deliveryStatus === 'received'
                                ? 'bg-[#1E293B] text-[#38BDF8]'
                                : msg.deliveryStatus === 'failed'
                                ? 'bg-[#2A1215] text-[#FCA5A5]'
                                : 'bg-[#281E10] text-[#FDE68A]'
                            }`}
                          >
                            {msg.deliveryStatus}
                          </span>
                          <span className="font-mono-tabular text-[#64748B]">{msg.timestamp}</span>
                          {onDeleteMessage && (
                            <button
                              type="button"
                              disabled={binBusyId === msg.id}
                              title="Move to Restored Bin"
                              aria-label="Delete message to Restored Bin"
                              onClick={async () => {
                                setBinBusyId(msg.id);
                                try {
                                  await onDeleteMessage(msg.id);
                                } finally {
                                  setBinBusyId(null);
                                }
                              }}
                              className="p-1 rounded bg-[#0D1219] hover:bg-[#2A1215] border border-[#1E293B] hover:border-[#EF4444]/40 text-[#64748B] hover:text-[#FCA5A5] cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-[#E2E8F0] leading-relaxed">{msg.text}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
