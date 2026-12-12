/** @jsxImportSource react */

export const FoxApisLogo = (props: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 512 512" {...props}>
    <title>FoxAPIs Logo</title>
    <defs>
      <radialGradient
        id="foxapis-cheek"
        gradientUnits="userSpaceOnUse"
        cx="256"
        cy="700"
        r="440"
      >
        <stop offset="0" stopColor="#e16556" />
        <stop offset="0.952" stopColor="#e16556" />
        <stop offset="0.968" stopColor="#e57441" />
        <stop offset="1" stopColor="#e57441" />
      </radialGradient>
      <linearGradient
        id="foxapis-nose"
        gradientUnits="userSpaceOnUse"
        x1="0"
        y1="262"
        x2="0"
        y2="442"
      >
        <stop offset="0" stopColor="#ed7d3d" />
        <stop offset="0.45" stopColor="#ed7d3d" />
        <stop offset="0.62" stopColor="#e26358" />
        <stop offset="1" stopColor="#e26358" />
      </linearGradient>
      <g id="foxapis-half">
        <polygon
          fill="#2f4196"
          points="256,116 204,116 90,4 69,4 67,192 8,322 14,336 256,510"
        />
        <polygon fill="#e46458" points="94,40 94,174 181,128" />
        <polygon
          fill="url(#foxapis-cheek)"
          points="90,213 216,281 216,406 166,325 40,325"
        />
      </g>
      <mask
        id="foxapis-chin"
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="512"
        height="512"
      >
        <rect width="512" height="512" fill="#fff" />
        <polygon fill="#000" points="52,338 152,338 205,455" />
        <polygon fill="#000" points="460,338 360,338 307,455" />
      </mask>
    </defs>
    <g mask="url(#foxapis-chin)">
      <use href="#foxapis-half" />
      <use href="#foxapis-half" transform="matrix(-1 0 0 1 512 0)" />
      <polygon
        fill="#2f4196"
        points="252,116 260,116 260,504 256,510 252,504"
      />
      <polygon
        fill="url(#foxapis-nose)"
        points="190,143 322,143 404,197 280,265 280,442 232,442 232,265 108,197"
      />
      <polygon
        fill="#2f4196"
        points="157,254 201,262 203,284 186,293 168,291 158,279"
      />
      <polygon
        fill="#2f4196"
        points="355,254 311,262 309,284 326,293 344,291 354,279"
      />
    </g>
  </svg>
);
