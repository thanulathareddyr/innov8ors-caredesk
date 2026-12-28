import React, { useMemo, useState } from 'react';
import { Check, Copy, CreditCard, Download, Lock, ShieldCheck, Stethoscope, X } from 'lucide-react';
import type { PatientOpdCard } from '../types/caredesk';

interface DigitalOpdCardProps {
  card: PatientOpdCard;
  onClose?: () => void;
  compact?: boolean;
}

function buildBarcodeBars(seed: string): number[] {
  const bars: number[] = [];
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  for (let i = 0; i < 36; i += 1) {
    hash ^= i * 131 + 17;
    hash = Math.imul(hash, 16777619);
    const width = (Math.abs(hash) % 3) + 1;
    bars.push(width);
  }
  return bars;
}

function downloadOpdCardPng(card: PatientOpdCard): void {
  const canvas = document.createElement('canvas');
  canvas.width = 880;
  canvas.height = 520;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const isTemp = card.isTemporaryIdentity;

  // Card background
  const grad = ctx.createLinearGradient(0, 0, 880, 520);
  grad.addColorStop(0, '#0C141D');
  grad.addColorStop(1, isTemp ? '#21180D' : '#0B2324');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 880, 520);

  // Subtle border
  ctx.strokeStyle = isTemp ? 'rgba(245, 158, 11, 0.55)' : 'rgba(20, 184, 166, 0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(20, 20, 840, 480);

  // Header
  ctx.fillStyle = '#5EEAD4';
  if (isTemp) ctx.fillStyle = '#FBBF24';
  ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
  ctx.fillText(card.hospitalName.toUpperCase(), 56, 78);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '16px system-ui, -apple-system, sans-serif';
  ctx.fillText(card.branchName || 'Digital OPD Registration Card', 56, 108);

  // Status tag
  ctx.fillStyle = isTemp ? '#FDE68A' : '#A7F3D0';
  ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(
    isTemp ? 'TEMPORARY ID · ADD MOBILE TO UPGRADE' : 'PERMANENT DIGITAL OPD CARD',
    824,
    78
  );
  ctx.textAlign = 'left';

  // Divider
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(56, 134);
  ctx.lineTo(824, 134);
  ctx.stroke();

  // UHID Hero
  ctx.fillStyle = '#94A3B8';
  ctx.font = '15px system-ui, -apple-system, sans-serif';
  ctx.fillText('HOSPITAL ID (UHID)', 56, 186);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = 'bold 54px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(card.uhid, 56, 248);

  // Patient name & masked phone
  ctx.fillStyle = '#94A3B8';
  ctx.font = '15px system-ui, -apple-system, sans-serif';
  ctx.fillText('PATIENT NAME', 56, 304);
  ctx.fillText('REGISTERED MOBILE', 450, 304);

  ctx.fillStyle = '#F1F5F9';
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  ctx.fillText(card.displayName.slice(0, 26), 56, 340);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(card.phoneMasked, 450, 340);

  // Barcode strip
  const bars = buildBarcodeBars(card.uhid);
  let x = 56;
  ctx.fillStyle = isTemp ? 'rgba(251, 191, 36, 0.7)' : 'rgba(94, 234, 212, 0.75)';
  for (let i = 0; i < bars.length; i += 1) {
    const w = bars[i] * 4;
    if (i % 2 === 0) {
      ctx.fillRect(x, 384, w, 46);
    }
    x += w + 6;
    if (x > 420) break;
  }

  // Privacy note
  ctx.fillStyle = '#94A3B8';
  ctx.font = '15px system-ui, -apple-system, sans-serif';
  ctx.fillText('Show or enter this ID for direct returning check-in.', 56, 466);
  ctx.fillStyle = '#6EE7B7';
  ctx.font = '14px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Privacy Lock: Past records require OTP / desk check', 824, 466);

  const link = document.createElement('a');
  link.download = `CareDesk-OPD-${card.uhid}.png`;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export const DigitalOpdCard: React.FC<DigitalOpdCardProps> = ({ card, onClose, compact = false }) => {
  const [copied, setCopied] = useState(false);
  const bars = useMemo(() => buildBarcodeBars(card.uhid), [card.uhid]);
  const isTemp = card.isTemporaryIdentity;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(card.uhid);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be blocked in strict iframe contexts
    }
  };

  return (
    <div
      className={`rounded-2xl border overflow-hidden shadow-2xl ${
        isTemp
          ? 'bg-gradient-to-br from-[#12161E] via-[#171612] to-[#23190D] border-[#F59E0B]/45'
          : 'bg-gradient-to-br from-[#0C131B] via-[#0E1A22] to-[#0B2627] border-[#14B8A6]/45'
      }`}
    >
      <div className="px-5 py-4 border-b border-white/10 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
              isTemp
                ? 'bg-[#2A1E0E] border-[#F59E0B]/40 text-[#FBBF24]'
                : 'bg-[#0C2C2E] border-[#14B8A6]/40 text-[#5EEAD4]'
            }`}
          >
            <Stethoscope className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-semibold text-[#F8FAFC] truncate">
              {card.hospitalName}
            </div>
            <div className="text-[11px] text-[#94A3B8] truncate">
              {isTemp ? 'Temporary Emergency Session Card' : 'Permanent Digital OPD Book'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-1 rounded-md border ${
              isTemp
                ? 'bg-[#2B1D0E] border-[#F59E0B]/40 text-[#FDE68A]'
                : 'bg-[#082B22] border-[#10B981]/40 text-[#6EE7B7]'
            }`}
          >
            {isTemp ? 'Temporary' : card.identityConfidence === 'family_shared_phone' ? 'Family ID' : 'Verified'}
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close OPD card"
              className="p-1 rounded-md text-[#94A3B8] hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className={compact ? 'p-4 space-y-3.5' : 'p-5 space-y-4'}>
        <div className="flex items-end justify-between gap-3 flex-wrap">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-widest text-[#94A3B8] mb-1">
              Hospital ID (UHID)
            </div>
            <div className="font-mono-tabular text-2xl sm:text-3xl font-bold tracking-wide text-white">
              {card.uhid}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/15 text-[#E2E8F0] cursor-pointer whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#34D399]" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy ID'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-1">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#94A3B8]">Patient</div>
            <div className="text-sm font-medium text-[#F1F5F9] truncate mt-0.5">
              {card.displayName}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#94A3B8]">Mobile</div>
            <div className="font-mono-tabular text-xs font-medium text-[#CBD5E1] mt-1 truncate">
              {card.phoneMasked}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/10">
          <svg
            viewBox="0 0 180 28"
            className="h-7 w-40 shrink-0"
            role="img"
            aria-label={`ID barcode for ${card.uhid}`}
          >
            {bars.map((w, idx) => {
              const x = bars.slice(0, idx).reduce((acc, v) => acc + v * 1.4 + 2.2, 0);
              if (idx % 2 !== 0 || x > 176) return null;
              return (
                <rect
                  key={idx}
                  x={x}
                  y={2}
                  width={w * 1.3}
                  height={24}
                  rx={0.5}
                  fill={isTemp ? '#FBBF24' : '#5EEAD4'}
                  fillOpacity={0.78}
                />
              );
            })}
          </svg>

          <button
            type="button"
            onClick={() => downloadOpdCardPng(card)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#0D9488] hover:bg-[#14B8A6] text-white cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save Card</span>
          </button>
        </div>

        <div className="rounded-lg bg-black/25 border border-[#10B981]/30 px-3 py-2 flex items-start gap-2 text-[11px] text-[#A7F3D0] leading-relaxed">
          {isTemp ? (
            <>
              <CreditCard className="w-3.5 h-3.5 text-[#FBBF24] shrink-0 mt-0.5" />
              <span className="text-[#FDE68A]">
                Add your 10-digit mobile number inside the call screen to upgrade this card to a permanent <strong>APL-</strong> OPD book.
              </span>
            </>
          ) : (
            <>
              <Lock className="w-3.5 h-3.5 text-[#34D399] shrink-0 mt-0.5" />
              <span>
                <strong>Privacy Lock active:</strong> Use this ID next time for direct entry. Past medical records stay hidden until verified by OTP or hospital desk.
              </span>
            </>
          )}
        </div>

        {!isTemp && (
          <div className="flex items-center gap-1.5 text-[10px] text-[#64748B]">
            <ShieldCheck className="w-3 h-3 text-[#5EEAD4]" />
            <span>All future appointments link under this single permanent hospital ID.</span>
          </div>
        )}
      </div>
    </div>
  );
};
