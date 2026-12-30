// Compact two-tone symbols for the three starting points.
export function TemplateIcon({ name }: { name: "box" | "briefcase" | "laptop" }) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {name === "box" ? (
        <>
          <path className="parcel-lid" d="M5 14 24 4l19 10-19 10Z" fill="currentColor" fillOpacity=".15" />
          <path d="M5 14v20l19 10V24Z" fill="currentColor" fillOpacity=".32" />
          <path d="M24 24v20l19-10V14Z" fill="currentColor" fillOpacity=".8" />
          <path className="parcel-lid" d="m15 9 19 10v7" strokeWidth="3.5" />
          <path d="m10 30 6 3" />
        </>
      ) : name === "briefcase" ? (
        <>
          <path className="case-handle" d="M16 14v-4q0-4 4-4h8q4 0 4 4v4" strokeWidth="3" />
          <rect
            x="4"
            y="13"
            width="40"
            height="28"
            rx="6"
            fill="currentColor"
            fillOpacity=".26"
          />
          <path
            d="M4 23v-5q0-5 6-5h28q6 0 6 5v5q-19 10-40 0Z"
            fill="currentColor"
            fillOpacity=".74"
          />
          <rect x="20" y="24" width="8" height="8" rx="2" fill="var(--surface)" />
        </>
      ) : (
        <>
          <rect
            x="6"
            y="8"
            width="36"
            height="26"
            rx="4"
            fill="currentColor"
            fillOpacity=".17"
          />
          <path className="screen-chart" d="M10 30 21 19l5 5 12-10v16Z" fill="currentColor" fillOpacity=".75" />
          <path d="M2 35h44l-3 5H5Z" fill="currentColor" fillOpacity=".38" />
          <path d="M21 35h6" stroke="var(--surface)" />
        </>
      )}
    </svg>
  );
}
