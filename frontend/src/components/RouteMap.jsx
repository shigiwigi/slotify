import React from "react";

const SLOTS = ["R1", "R2", "R3", "R4"];
const slotX = (i) => 30 + i * 70;

/**
 * Directional map from the ramp to a reserved top-floor bay.
 * Accepts `targetSlot` (what CustomerDashboard passes) or the older `slot` prop.
 */
export default function RouteMap({ targetSlot, slot }) {
  const wanted = targetSlot || slot;
  const target = SLOTS.indexOf(wanted);
  const targetCenter = target >= 0 ? slotX(target) + 28 : 0;

  return (
    <svg
      viewBox="0 0 320 190"
      className="w-full drop-shadow-xl"
      role="img"
      aria-label={target >= 0 ? `Route from the ramp to bay ${wanted}` : "Top floor map"}
    >
      <style>
        {`
          @keyframes march {
            to { stroke-dashoffset: -24; }
          }
          .route-path {
            animation: march 1.5s linear infinite;
          }
          .pulse-glow {
            animation: pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite;
          }
          @keyframes pulse {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.6; }
          }
        `}
      </style>

      {/* Main Glass Background */}
      <rect x="4" y="4" width="312" height="182" rx="16" fill="#05080f" stroke="#232f4e" strokeWidth="1.5" />

      {/* Decorative Grid Lines (Optional Tech Vibe) */}
      <path d="M4 60 h312 M4 130 h312 M100 4 v182 M220 4 v182" stroke="#ffffff" strokeOpacity="0.02" strokeWidth="1" />

      {/* Bays */}
      {SLOTS.map((s, i) => {
        const isTarget = i === target;
        return (
          <g key={s}>
            {isTarget && (
              <rect
                x={slotX(i) - 4}
                y="16"
                width="64"
                height="58"
                rx="10"
                fill="#3b82f6"
                fillOpacity="0.15"
                className="pulse-glow"
              />
            )}
            <rect
              x={slotX(i)}
              y="20"
              width="56"
              height="50"
              rx="8"
              fill={isTarget ? "#1d4ed8" : "#11182c"}
              stroke={isTarget ? "#60a5fa" : "#232f4e"}
              strokeWidth={isTarget ? 2 : 1.5}
            />
            <text
              x={slotX(i) + 28}
              y="50"
              textAnchor="middle"
              fill={isTarget ? "#ffffff" : "#64748b"}
              fontSize="14"
              fontWeight="800"
              fontFamily="ui-monospace, 'JetBrains Mono', monospace"
              letterSpacing="-0.5"
            >
              {s}
            </text>
          </g>
        );
      })}

      {/* Driveway */}
      <rect x="30" y="90" width="260" height="32" rx="8" fill="#0a0f1d" stroke="#1a233d" strokeWidth="1.5" />
      <text x="160" y="110" textAnchor="middle" fill="#475569" fontSize="11" fontWeight="600" letterSpacing="1">
        MAIN DRIVEWAY
      </text>

      {/* Entry Ramp Node */}
      <rect x="30" y="145" width="76" height="30" rx="8" fill="#11182c" stroke="#3b82f6" strokeWidth="1.5" />
      <text x="68" y="164" textAnchor="middle" fill="#93c5fd" fontSize="11" fontWeight="700">
        Ramp Up
      </text>

      {/* Navigation Path Rendering */}
      {target >= 0 && (
        <>
          {/* Faint background track */}
          <path
            d={`M68 145 V106 H${targetCenter} V75`}
            fill="none"
            stroke="#1e3a8a"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Animated marching ants line */}
          <path
            d={`M68 145 V106 H${targetCenter} V75`}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="3.5"
            strokeDasharray="8 6"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="route-path"
          />
          {/* Final Arrowhead */}
          <path
            d={`M${targetCenter - 6} 83 L${targetCenter} 73 L${targetCenter + 6} 83`}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Starting Dot */}
          <circle cx="68" cy="145" r="5" fill="#05080f" stroke="#38bdf8" strokeWidth="2.5" />
        </>
      )}
    </svg>
  );
}