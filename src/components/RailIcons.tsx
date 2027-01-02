export function ApkAndroidIcon({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="16" fill="#FFFFFF" />
      <defs>
        <radialGradient id="androidHeadGrad" cx="42%" cy="32%" r="65%">
          <stop offset="0%" stopColor="#65E89B" />
          <stop offset="55%" stopColor="#34C76F" />
          <stop offset="100%" stopColor="#1B8F4C" />
        </radialGradient>
        <linearGradient id="androidAntGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#5BE092" />
          <stop offset="100%" stopColor="#219E55" />
        </linearGradient>
      </defs>
      {/* Left Antenna */}
      <line
        x1="21"
        y1="26"
        x2="15"
        y2="16"
        stroke="url(#androidAntGrad)"
        strokeWidth="4.2"
        strokeLinecap="round"
      />
      {/* Right Antenna */}
      <line
        x1="43"
        y1="26"
        x2="49"
        y2="16"
        stroke="url(#androidAntGrad)"
        strokeWidth="4.2"
        strokeLinecap="round"
      />
      {/* Android Head Dome */}
      <path
        d="M11 46C11 33.2 20.4 23 32 23C43.6 23 53 33.2 53 46H11Z"
        fill="url(#androidHeadGrad)"
      />
      {/* Subtle glossy highlight */}
      <ellipse cx="26" cy="31" rx="8" ry="3.2" fill="#FFFFFF" fillOpacity="0.22" transform="rotate(-12 26 31)" />
      {/* Eyes */}
      <ellipse cx="23.5" cy="37" rx="2.6" ry="3" fill="#0B1117" />
      <ellipse cx="40.5" cy="37" rx="2.6" ry="3" fill="#0B1117" />
      <circle cx="24.4" cy="35.8" r="0.9" fill="#FFFFFF" fillOpacity="0.7" />
      <circle cx="41.4" cy="35.8" r="0.9" fill="#FFFFFF" fillOpacity="0.7" />
    </svg>
  );
}

export function MoviesClapperIcon({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="16" fill="#E53935" />
      {/* Shadow */}
      <ellipse cx="32" cy="49" rx="17" ry="2.8" fill="#B71C1C" fillOpacity="0.75" />
      {/* Clapperboard Base */}
      <g transform="rotate(-5 32 36)">
        <rect x="13" y="27" width="38" height="21" rx="3.2" fill="#212529" />
        {/* White Slate Lines */}
        <line x1="17" y1="35" x2="47" y2="35" stroke="#F8F9FA" strokeWidth="1.9" strokeLinecap="round" />
        <line x1="26" y1="35" x2="26" y2="40" stroke="#F8F9FA" strokeWidth="1.7" />
        <line x1="38" y1="35" x2="38" y2="40" stroke="#F8F9FA" strokeWidth="1.7" />
        <line x1="17" y1="40" x2="47" y2="40" stroke="#F8F9FA" strokeWidth="1.9" strokeLinecap="round" />
        <line x1="17" y1="44.5" x2="47" y2="44.5" stroke="#F8F9FA" strokeWidth="1.9" strokeLinecap="round" />
        {/* Bottom Stripe Bar */}
        <rect x="13" y="26.5" width="38" height="5.5" rx="1.4" fill="#181B1E" />
        <polygon points="18,26.5 22,26.5 19.5,32 15.5,32" fill="#F8F9FA" />
        <polygon points="27,26.5 31,26.5 28.5,32 24.5,32" fill="#F8F9FA" />
        <polygon points="36,26.5 40,26.5 37.5,32 33.5,32" fill="#F8F9FA" />
        <polygon points="45,26.5 49,26.5 46.5,32 42.5,32" fill="#F8F9FA" />
      </g>
      {/* Open Top Clapper Arm */}
      <g transform="rotate(-22 14 27)">
        <rect x="13" y="21" width="38" height="5.6" rx="1.5" fill="#1F2327" />
        <polygon points="18,21 22,21 20,26.6 16,26.6" fill="#F8F9FA" />
        <polygon points="27,21 31,21 29,26.6 25,26.6" fill="#F8F9FA" />
        <polygon points="36,21 40,21 38,26.6 34,26.6" fill="#F8F9FA" />
        <polygon points="45,21 49,21 47,26.6 43,26.6" fill="#F8F9FA" />
      </g>
      {/* Hinge pin */}
      <circle cx="15.8" cy="27.2" r="1.4" fill="#ADB5BD" />
    </svg>
  );
}
