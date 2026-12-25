// Illustrative storefront with sample figures, independent of any seller account.
export function ShopArt() {
  return (
    <svg viewBox="0 0 610 490" className="shop-art" aria-hidden="true">
      <defs>
        <linearGradient id="wall" x2="0" y2="1">
          <stop stopColor="#dfead9" />
          <stop offset="1" stopColor="#fffdf1" />
        </linearGradient>
        <linearGradient id="roof" x2="0" y2="1">
          <stop stopColor="#53bf92" />
          <stop offset="1" stopColor="#178260" />
        </linearGradient>
        <linearGradient id="pane" x2="1" y2="1">
          <stop stopColor="#0a493f" />
          <stop offset="1" stopColor="#348779" />
        </linearGradient>
        <filter id="drop" x="-40%" y="-50%" width="180%" height="210%">
          <feDropShadow dx="0" dy="11" stdDeviation="10" floodColor="#134537" floodOpacity=".16" />
        </filter>
        <pattern id="dots" width="17" height="17" patternUnits="userSpaceOnUse">
          <circle cx="4" cy="4" r="1.6" fill="#9acaaf" />
        </pattern>
      </defs>
      <circle cx="316" cy="246" r="217" fill="#d5efdd" />
      <path fill="url(#dots)" d="M30 173h125v120H30zM460 282h120v115H460z" />
      <ellipse cx="302" cy="430" rx="246" ry="22" fill="#b6d9c6" />
      <g filter="url(#drop)">
        <rect x="121" y="148" width="368" height="269" rx="8" fill="url(#wall)" />
        <rect x="121" y="220" width="368" height="34" fill="#163a31" opacity=".09" />
        <rect x="105" y="408" width="398" height="18" rx="7" fill="#276853" />
        <rect x="99" y="404" width="410" height="12" rx="6" fill="#66ad8d" />
        <g fill="url(#pane)" stroke="#155345" strokeWidth="7">
          <rect x="150" y="267" width="176" height="105" rx="6" />
          <rect x="350" y="267" width="112" height="134" rx="5" />
        </g>
        <path
          fill="white"
          opacity=".13"
          d="M154 323l52-52h50L159 368h-5zM175 368l97-97h15l-97 97zM354 346l76-75h28v18L354 393z"
        />
        <path stroke="#124b41" strokeWidth="7" d="M237 268v102M404 268v132" />
        <path stroke="#ffd178" strokeWidth="6" strokeLinecap="round" d="M391 329v18m26-18v18" />
        <rect x="139" y="368" width="198" height="12" fill="#6cb99a" rx="5" />
        <rect x="336" y="397" width="139" height="12" fill="#fffef3" rx="5" />
        <g transform="translate(267 322) rotate(-9)">
          <path d="M-28 0L0-28 28 0" stroke="#ffeabb" fill="none" strokeWidth="2" />
          <rect x="-32" y="-5" width="64" height="28" rx="5" fill="#ffcc69" />
          <text y="14" textAnchor="middle" fontSize="15" fontWeight="bold" fill="#173c32">
            OPEN
          </text>
        </g>
        <rect x="136" y="105" width="338" height="65" rx="12" fill="#124b3c" />
        <text
          x="305"
          y="140"
          textAnchor="middle"
          fontSize="26"
          letterSpacing="-1"
          fontWeight="bold"
          fill="white"
        >
          SellerDesk <tspan fill="#bdeb95">LK</tspan>
        </text>
        {Array.from({ length: 9 }, (_, i) => (
          <g key={i}>
            <path
              d={`M${143 + 36 * i} 153h36L${80 + 50 * (i + 1)} 207h-50Z`}
              fill={i % 2 ? '#fffbea' : 'url(#roof)'}
            />
            <path d={`M${80 + i * 50} 207h50v6a25 25 0 0 1-50 0Z`} fill={i % 2 ? '#efe9cf' : '#13684f'} />
          </g>
        ))}
      </g>
      <g transform="translate(91 384)">
        <path d="M5 6Q-52-5-48-59Q1-55 5 6M6 6Q-20-74 12-99Q41-66 6 6" fill="#229268" />
        <path d="M8 5Q17-50 53-54Q57-10 8 5" fill="#5abb79" />
        <path d="M-24 0h66l-9 47h-48Z" fill="#df8a44" />
        <rect x="-29" y="-4" width="76" height="14" rx="5" fill="#ffbc66" />
      </g>
      {[
        [426, 374, 1],
        [478, 323, 0.84],
        [508, 391, 0.8],
      ].map(([x, y, k]) => (
        <g key={x} transform={`translate(${x} ${y}) scale(${k})`}>
          <path d="M0 0l55-9 27 12v60l-55 9L0 59Z" fill="#ffd18a" />
          <path d="M0 0l27 13v59L0 59Z" fill="#d98e45" />
          <path d="M27 13l55-10v60l-55 9Z" fill="#efac5c" />
          <path d="M22-4l11-2L60 7v19l-11 2V9Z" fill="#fff0bc" />
          <path d="M37 54l16-3" stroke="#946134" strokeWidth="4" />
        </g>
      ))}
      <g filter="url(#drop)" transform="translate(8 49) rotate(-5 94 54)">
        <rect width="184" height="109" rx="17" fill="white" />
        <text x="17" y="26" fontSize="14" fill="#4a7166">
          Sales today
        </text>
        <text x="17" y="53" fontSize="22" fontWeight="bold" fill="#103e34">
          LKR 24,500
        </text>
        <path d="M18 90l25-14 20 6 29-16 25 9 46-22v44H18Z" fill="#dff6e9" />
        <path
          d="M18 90l25-14 20 6 29-16 25 9 46-22m-12 0h12v12"
          stroke="#249468"
          strokeWidth="4"
          fill="none"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </g>
      <g transform="translate(415 64) rotate(6)" filter="url(#drop)">
        <rect width="173" height="65" rx="16" fill="white" />
        <circle cx="34" cy="32" r="20" fill="#d6f5de" />
        <path d="M25 32l6 6 12-13" stroke="#157952" strokeWidth="4" strokeLinecap="round" fill="none" />
        <text x="62" y="29" fontSize="15" fill="#173f36" fontWeight="bold">
          Payment
        </text>
        <text x="62" y="47" fontSize="14" fill="#327a5d">
          Received
        </text>
      </g>
      <path
        fill="#e9ab3b"
        d="M376 28q1 20 18 21-17 1-18 21-1-20-18-21 17-1 18-21M562 217q0 17 15 18-15 1-15 18-1-17-15-18 14-1 15-18"
      />
    </svg>
  );
}
