// Hold-to-delete (15 Dec 2026): destructive actions need a deliberate
// press-and-hold with a warm progress fill — releasing, sliding off,
// blurring or pressing Escape cancels and nothing happens. Holding is
// never the only way: keyboard users can hold Space, press Enter twice,
// or use the visible two-step alternative (arm, then press again).
import { useEffect, useId, useRef, useState } from "react";

type Props = {
  /** Visible idle label, e.g. "Hold to delete case". */
  label: string;
  /** Label while the action is running, e.g. "Deleting…". */
  pendingLabel?: string;
  /** Accessible name; defaults to the label plus hold/keyboard instructions. */
  ariaLabel?: string;
  onConfirm: () => void;
  disabled?: boolean;
  /** How long the press must be held. Longer for bigger losses. */
  durationMs?: number;
  className?: string;
  /** "dark" when the button sits on a dark panel (family watches). */
  tone?: "light" | "dark";
};

export function HoldToDelete({
  label,
  pendingLabel,
  ariaLabel,
  onConfirm,
  disabled = false,
  durationMs = 1200,
  className = "",
  tone = "light",
}: Props) {
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [armed, setArmed] = useState(false);
  const [status, setStatus] = useState("");
  const raf = useRef(0);
  const startAt = useRef(0);
  const holdingRef = useRef(false);
  const armedRef = useRef(false);
  const armTimer = useRef(0);
  const btnRef = useRef<HTMLButtonElement>(null);
  const hintId = useId();

  const stopRaf = () => cancelAnimationFrame(raf.current);

  const disarm = () => {
    armedRef.current = false;
    setArmed(false);
    window.clearTimeout(armTimer.current);
  };

  const cancelHold = (announce: boolean) => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    stopRaf();
    setHolding(false);
    setProgress(0);
    if (announce) setStatus("Cancelled — nothing was deleted. Hold the button to confirm, release to cancel.");
  };

  const confirm = () => {
    holdingRef.current = false;
    stopRaf();
    setHolding(false);
    setProgress(0);
    disarm();
    setStatus("");
    onConfirm();
  };

  const startHold = () => {
    if (disabled || holdingRef.current) return;
    if (armedRef.current) { confirm(); return; }
    holdingRef.current = true;
    setHolding(true);
    setStatus("Holding — keep holding to confirm, release to cancel.");
    startAt.current = performance.now();
    const tick = (now: number) => {
      if (!holdingRef.current) return;
      const p = Math.min(1, (now - startAt.current) / durationMs);
      setProgress(p);
      if (p >= 1) { confirm(); return; }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };

  const arm = () => {
    if (disabled) return;
    cancelHold(false);
    armedRef.current = true;
    setArmed(true);
    setProgress(0);
    setStatus("Armed. Press Enter again to confirm, or Escape to cancel.");
    window.clearTimeout(armTimer.current);
    armTimer.current = window.setTimeout(() => {
      disarm();
      setStatus("Cancelled — nothing was deleted.");
    }, 6000);
  };

  useEffect(() => () => { stopRaf(); window.clearTimeout(armTimer.current); }, []);
  useEffect(() => { if (disabled) { cancelHold(false); disarm(); } }, [disabled]);

  const pct = Math.round(progress * 100);
  const visible = disabled && pendingLabel
    ? pendingLabel
    : armed
      ? "Press again to confirm"
      : holding
        ? `Keep holding… ${pct}%`
        : label;

  return (
    <span className="hold-delete-wrap">
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel ?? `${label}. Press and hold to confirm; release to cancel. Keyboard: hold Space, or press Enter twice.`}
        aria-describedby={hintId}
        data-holding={holding ? "true" : undefined}
        data-armed={armed ? "true" : undefined}
        className={`hold-delete ${className}`}
        onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); startHold(); } }}
        onPointerUp={() => cancelHold(true)}
        onPointerLeave={() => cancelHold(true)}
        onPointerCancel={() => cancelHold(true)}
        onContextMenu={(e) => e.preventDefault()}
        onClick={(e) => e.preventDefault()}
        onBlur={() => { cancelHold(true); if (armedRef.current) { disarm(); setStatus("Cancelled — nothing was deleted."); } }}
        onKeyDown={(e) => {
          if (e.key === "Escape") { cancelHold(true); if (armedRef.current) { disarm(); setStatus("Cancelled — nothing was deleted."); } return; }
          if (e.repeat) return;
          if (e.key === " ") { e.preventDefault(); startHold(); }
          else if (e.key === "Enter") { e.preventDefault(); if (armedRef.current) confirm(); else arm(); }
        }}
        onKeyUp={(e) => { if (e.key === " ") { e.preventDefault(); cancelHold(true); } }}
      >
        <span aria-hidden className="hold-delete-fill" style={{ transform: `scaleX(${armed ? 1 : progress})` }} />
        <span aria-hidden className="hold-delete-bar" style={{ transform: `scaleX(${armed ? 1 : progress})` }} />
        <span className="hold-delete-label">{visible}</span>
      </button>
      <button
        type="button"
        disabled={disabled}
        className={`hold-delete-alt hold-delete-alt-${tone}`}
        aria-label={`Can't hold? Two-step instead: ${label}`}
        onClick={() => { arm(); btnRef.current?.focus(); }}
      >
        Can't hold? Two-step instead
      </button>
      <span id={hintId} className="sr-only">
        Press and hold to confirm; release to cancel. Keyboard alternative: hold Space, press Enter twice, or use the two-step button.
      </span>
      <span aria-live="polite" className="sr-only">{status}</span>
    </span>
  );
}
