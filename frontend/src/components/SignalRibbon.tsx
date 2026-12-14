import { memo, useId, type CSSProperties } from "react";

// The strands share a central crossing, so the wave stays anchored to the mark.
function curve(strand: number, phase: number) {
  const sway = Math.sin(phase);
  const lift = Math.cos(phase);
  const edge = 53 * strand;
  const bow = 54 * strand;
  return [
    `M-25 ${105 - 38 * sway - edge}`,
    `C170 ${92 - 110 * lift + bow * 0.4} 355 ${105 + 112 * lift - 55 * sway + bow}`,
    `600 ${105 + 6 * strand}`,
    `S1010 ${118 + 110 * lift + 45 * sway - bow * 0.5} 1225 ${100 - 40 * sway + edge}`,
  ].join(" ");
}

const strands = Array.from({ length: 17 }, (_, i) => {
  const poses = Array.from({ length: 4 }, (_, step) =>
    curve(i / 8 - 1, (step * Math.PI) / 2),
  );
  return {
    d: poses[0],
    style: {
      "--wave-a": `path("${poses[0]}")`,
      "--wave-b": `path("${poses[1]}")`,
      "--wave-c": `path("${poses[2]}")`,
      "--wave-d": `path("${poses[3]}")`,
    } as CSSProperties,
  };
});

export const SignalRibbon = memo(function SignalRibbon() {
  const ink = useId();
  return (
    <svg
      className="signal"
      viewBox="0 0 1200 210"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={ink}>
          <stop stopColor="#52caff" />
          <stop offset=".31" stopColor="#407bff" />
          <stop offset=".56" stopColor="#596fff" />
          <stop offset=".82" stopColor="#9770ff" />
          <stop offset="1" stopColor="#729aff" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${ink})`} strokeWidth=".9" opacity=".32">
        {strands.map((strand, i) => (
          <path key={i} {...strand} />
        ))}
      </g>
      <g stroke={`url(#${ink})`} strokeLinecap="round">
        {[2, 8, 14].map((i) => (
          <path key={i} {...strands[i]} pathLength={1200} className="pulse" />
        ))}
      </g>
    </svg>
  );
});
