import type { CSSProperties } from "react";

const paths = {
  menu: "M3 5h18M3 12h18M3 19h18",
  panel:
    "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm4 0v16",
  plus: "M12 5v14M5 12h14",
  offline: "M3 3l18 18M2 8q1.5-1.4 3.6-2.2M9.8 4.7Q16.5 4 22 8M5.5 12Q8 10 10 10m5.5.6q1.5.4 3 1.4M9 16q3-2.5 6 0M12 20h.01",
  profile: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0",
  chat: "M21 11.6a8.8 8.8 0 0 1-9 8.8 10 10 0 0 1-4.1-.9L3 21l1.5-4.9A8.8 8.8 0 0 1 3 11.6a9 8.8 0 0 1 18 0ZM8 10h8m-8 4h5",
  lock: "M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm1 0V7a5 5 0 0 1 10 0v3m-5 4v3",
  history: "M3 4v5h5M3.3 9A9 9 0 1 1 3 14m9-7v5l3 2",
  lab: "M8 3h8m-6 0v6l-6 9a2 2 0 0 0 1.8 3h12.4a2 2 0 0 0 1.8-3l-6-9V3M7 14h10",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9.1 9a3 3 0 1 1 4.7 2.5c-1.3.8-1.8 1.2-1.8 2.5m0 3h.01",
  external: "M6 18 18 6M6 6h12v12",
  chevron: "m9 6 6 6-6 6",
  back: "M19 12H5m6-6-6 6 6 6",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.4 1.4m11.34 11.34 1.4 1.4M4.93 19.07l1.4-1.4M17.67 6.33l1.4-1.4",
  moon: "M21 13A9.1 9.1 0 0 1 11 3a9.1 9.1 0 1 0 10 10Z",
  play: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM10 8l6 4-6 4Z",
  pause: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9.7 8.5v7m4.6-7v7",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  bulb: "M9 18c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9H9Zm1 3h4",
  sliders: "M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4",
  pulse: "M2 12h5l4-9 4 18 3-9h4",
  basket: "M3 9h18l-2 11H5L3 9ZM9 4 6 9m9-5 3 5M10 13v3m4-3v3",
  cpu: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  spark: "m12 3 2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6L12 3Z",
  box: "m12 3 9 5-9 5-9-5 9-5ZM3 8v9l9 5 9-5V8M12 13v9M7.5 5.5l9 5",
  briefcase:
    "M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 11l9 4 9-4M12 12v4M3 7h18v13H3V7Z",
  laptop: "M5 4h14v12H5V4ZM2 20l3-4h14l3 4H2Z",
  arrow: "M5 12h14m-5-5 5 5-5 5",
  layers: "m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5",
  check: "m5 12 4 4L19 6",
  edit: "m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15l-1 6",
  info: "M12 11v6M12 7v.1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  close: "m6 6 12 12M6 18 18 6",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  chart: "M4 3v18h17M8 16v-5m5 5V7m5 9v-8",
} as const;

export type IconName = keyof typeof paths;

export function InterfaceIcon({
  name,
  size = 20,
  style,
}: {
  name: IconName;
  size?: number;
  style?: CSSProperties;
}) {
  return (
    <svg
      width={`${size / 16}rem`}
      height={`${size / 16}rem`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      <path d={paths[name]} />
    </svg>
  );
}
