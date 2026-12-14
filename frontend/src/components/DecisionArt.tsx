import { SignalRibbon } from "./SignalRibbon";

/** The same stacked shapes as the navigation mark, drawn at display size. */
export function DecisionArt() {
  return (
    <div className="decision-art" aria-hidden="true">
      <SignalRibbon />
      <svg className="crystal" viewBox="0 0 320 158" fill="none">
        <defs>
          <linearGradient id="base" x2=".95" y2=".5">
            <stop stopColor="#88a2ff" />
            <stop offset=".48" stopColor="#4656ec" />
            <stop offset="1" stopColor="#9188ff" />
          </linearGradient>
          <linearGradient id="rim">
            <stop stopColor="#4763e2" />
            <stop offset=".46" stopColor="#212ebe" />
            <stop offset=".51" stopColor="#4051f3" />
            <stop offset="1" stopColor="#8677ff" />
          </linearGradient>
          <linearGradient id="glass" x1=".2" y1=".1" x2=".8" y2="1">
            <stop stopColor="#f9fdff" />
            <stop offset=".39" stopColor="#85ceff" />
            <stop offset=".72" stopColor="#6da4ff" />
            <stop offset="1" stopColor="#cad7ff" />
          </linearGradient>
          <linearGradient id="edge">
            <stop stopColor="#a5dfff" />
            <stop offset=".34" stopColor="#5291ff" />
            <stop offset=".5" stopColor="#92bfff" />
            <stop offset=".8" stopColor="#627eff" />
            <stop offset="1" stopColor="#cadbff" />
          </linearGradient>
          <linearGradient id="face" x1=".15" y1=".15" x2=".78" y2=".88">
            <stop stopColor="#89e7ff" />
            <stop offset=".33" stopColor="#499dff" />
            <stop offset=".76" stopColor="#3a67fe" />
            <stop offset="1" stopColor="#7073ff" />
          </linearGradient>
          <linearGradient id="side">
            <stop stopColor="#82c5ff" />
            <stop offset=".2" stopColor="#327dfd" />
            <stop offset=".45" stopColor="#2049ec" />
            <stop offset=".5" stopColor="#4a83ff" />
            <stop offset=".55" stopColor="#304ef0" />
            <stop offset=".9" stopColor="#4644dd" />
            <stop offset="1" stopColor="#738cff" />
          </linearGradient>
          <path
            id="tile"
            d="M151 18q9-4.5 18 0l44 22q10 5 0 10l-44 22q-9 4.5-18 0l-44-22q-10-5 0-10Z"
          />
          <path
            id="thickness"
            d="M102 45h116v8q0 3-5 5l-44 22q-9 4.5-18 0l-44-22q-5-2-5-5Z"
          />
          <path id="glint" d="M0-10Q1-1 9 0 1 1 0 10-1 1-9 0-1-1 0-10" />
        </defs>
        <g className="crystal-base" transform="translate(0 53)">
          <use href="#thickness" fill="url(#rim)" />
          <use href="#tile" fill="url(#base)" stroke="#b5acff" />
        </g>
        <g className="crystal-middle" transform="translate(0 27)">
          <use href="#thickness" fill="url(#edge)" />
          <use
            href="#tile"
            fill="url(#glass)"
            stroke="#f3f8ff"
            strokeWidth="1.5"
          />
        </g>
        <g className="crystal-face">
          <use href="#thickness" fill="url(#side)" />
          <use
            href="#tile"
            fill="url(#face)"
            stroke="#bfe7ff"
            strokeWidth="1.4"
          />
          <path
            d="M160 28c3 10 7 13 24 17-17 3-21 7-24 17-3-10-7-14-24-17 17-4 21-7 24-17"
            fill="white"
          />
        </g>
        <g className="glints">
          <g transform="translate(235 24)">
            <use href="#glint" fill="#809bff" />
          </g>
          <g transform="translate(74 92) scale(.8)">
            <use href="#glint" fill="#5b9cff" />
          </g>
          <g transform="translate(276 96) scale(.52)">
            <use href="#glint" fill="#a793ff" />
          </g>
        </g>
        <circle cx="92" cy="33" r="3" fill="#7abdff" />
        <circle cx="34" cy="55" r="1.8" fill="#83a6ff" />
        <circle cx="226" cy="119" r="2.7" fill="#8176ff" />
      </svg>
    </div>
  );
}
