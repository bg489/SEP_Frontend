type SceneProps = {
  rule: "collision" | "lane_invasion" | "ttc" | "red_light" | "route_incomplete" | "freezing";
  value?: number;
  vi: boolean;
};

const asphalt = "#66777e";

function Road({ divided }: { divided: boolean }) {
  return <>
    <rect width="320" height="92" fill="#cee8d2" />
    <path d="M0 46H320" stroke="#a1c7af" strokeWidth="72" />
    <path d="M0 46H320" stroke={asphalt} strokeWidth="68" />
    <path d="M0 17H320M0 75H320" stroke="#e4ece9" strokeWidth="1.5" />
    <path d={divided ? "M0 46H320" : "M0 27H320M0 65H320"}
      stroke="#fff" opacity={divided ? 1 : 0.55} strokeDasharray={divided ? undefined : "17 13"} strokeWidth="2" />
    {[[25, 2], [116, 90], [243, 0], [297, 94]].map(([x, y]) =>
      <g key={x} transform={`translate(${x} ${y})`}>
        <ellipse cx="5" cy="2" rx="16" ry="8" fill="#163f3524" />
        <circle cx="-7" r="6" fill="#79b186" />
        <circle cx="8" r="8" fill="#4d9872" />
        <circle cy="-2" r="8" fill="#66b084" />
        <circle cx="-2" cy="-3" r="5" fill="#95cb94" />
      </g>)}
  </>;
}

function Car({ x, y = 46, angle = 0, other = false }: {
  x: number; y?: number; angle?: number; other?: boolean;
}) {
  return <g transform={`translate(${x} ${y}) rotate(${angle})`}>
    <rect x="-29" y="-10" width="62" height="26" rx="8" fill="#152c3f" opacity=".33" />
    <rect x="-31" y="-13" width="62" height="26" rx="8" fill={other ? "#ff8957" : "#479eff"}
      stroke={other ? "#963824" : "#174d92"} strokeWidth="1.6" />
    <path d="M-26-10H21Q28-10 29-5" stroke="#fff" opacity=".75" strokeWidth="1.6" fill="none" />
    <path d="M-26 10H22Q29 10 29 4" stroke={other ? "#df542e" : "#226ad6"} strokeWidth="3" fill="none" />
    <path d="M-20-8Q-22 0-20 8L-13 10H10L17 8Q20 0 17-8L10-10H-13Z" fill="#1d3b54" />
    <path d="M10-8L16-6L12 6H10ZM-19-6L-15-8L-18 5Z" fill="#5b849a" />
    <rect x="-13" y="-7.5" width="21" height="15" rx="3" fill={other ? "#ffad6c" : "#7bc2ff"} />
    <path d="M8-10L10-15M8 10L10 15" stroke={other ? "#ff8957" : "#479eff"} strokeWidth="3" />
    <path d="M28-8L29-4M28 8L29 4" stroke="#fff7cb" strokeWidth="3" />
    <path d="M-29-8V-4M-29 8V4" stroke="#ef4235" strokeWidth="3" />
  </g>;
}

function Measure({ x, y, text }: { x: number; y: number; text: string }) {
  return <g transform={`translate(${x} ${y})`}>
    <rect x="-32" y="-11" width="64" height="22" rx="7" fill="#14382f" />
    <text textAnchor="middle" y="5" fontSize="14" fontWeight="700" fill="white">{text}</text>
  </g>;
}

function Diagram({ rule, value, vi }: SceneProps) {
  const label = (unit: string) => (value != null && Number.isFinite(value)
    ? value.toLocaleString(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 3 }) : "—") + " " + unit;
  switch (rule) {
    case "collision":
      return <>
        <path d="M25 34L114 38M25 50L114 54M296 32L212 38M296 48L212 54" stroke="#455862" strokeWidth="4" />
        <Car x={126} angle={5} />
        <Car x={194} angle={175} other />
        <path d="M160 13L166 34L184 23L174 43L190 48L171 54L182 73L164 62L158 80L154 62L136 73L146 54L131 46L148 42L138 23L155 34Z"
          fill="#ff663d" stroke="#ffbf50" strokeWidth="2" />
        <path d="M160 31L164 42L173 39L168 47L176 51L165 53L160 64L155 53L146 50L153 46L148 38L157 42Z" fill="#fff6bb" />
      </>;
    case "lane_invasion":
      return <>
        <path d="M14 60H93Q125 60 159 46T223 32H303" fill="none" stroke="#b1ddff" strokeWidth="2" strokeDasharray="6 5" />
        <path d="M296 25L303 32L296 39" fill="none" stroke="#b1ddff" strokeWidth="2" />
        <path d="M104 46H216" stroke="#ff8050" strokeWidth="9" opacity=".45" />
        <path d="M104 46H216" stroke="#ffd089" strokeWidth="3" />
        <Car x={160} angle={-21} />
        <g transform="translate(203 46)">
          <circle r="10" fill="#e45334" stroke="#ffe8d4" strokeWidth="1.5" />
          <path d="M0-5V1M0 5V5" stroke="white" strokeWidth="3" />
        </g>
      </>;
    case "ttc":
      return <>
        <path d="M11 42H30M19 50H30" stroke="#cae8ff" strokeWidth="2" />
        <Car x={70} />
        <Car x={250} other />
        <path d="M110 37V59M210 37V59M110 53H210M116 48L110 53L116 58M204 48L210 53L204 58"
          stroke="#ffdb8c" strokeWidth="2" fill="none" />
        <Measure x={160} y={34} text={label("s")} />
      </>;
    case "red_light":
      return <>
        <path d="M176 0V92M244 0V92" stroke="#edf4ef" strokeWidth="3" />
        <path d="M176 0V17Q176 28 164 28V64Q176 64 176 75V92H244V75Q244 64 256 64V28Q244 28 244 17V0Z" fill={asphalt} />
        <path d="M211 0V92" stroke="white" strokeDasharray="9 12" opacity=".65" strokeWidth="2" />
        <path d="M148 21V71" stroke="white" strokeDasharray="6 5" strokeWidth="19" strokeLinecap="butt" />
        <path d="M121 18V74" stroke="#ff8665" strokeWidth="5" />
        <Car x={108} />
        <g transform="translate(208 44)">
          <rect x="-38" y="-15" width="76" height="30" rx="10" fill="#183035" stroke="#e6edef" strokeWidth="2" />
          <circle cx="-23" r="12" fill="#fe5949" opacity=".35" />
          <circle cx="-23" r="8" fill="#ff483f" stroke="#ffa19b" strokeWidth="2" />
          <circle r="8" fill="#735e3b" />
          <circle cx="23" r="8" fill="#325952" />
        </g>
      </>;
    case "route_incomplete":
      return <>
        <circle cx="239" cy="49" r="100" fill="#fff0a3" fillOpacity=".38" stroke="#ffdf83" strokeWidth="2" />
        <Car x={73} />
        <path d="M139 43V59M239 43V59M139 51H239" stroke="#fff9d1" strokeWidth="2" />
        <Measure x={187} y={33} text={label("m")} />
        <path d="M239 56V21" stroke="#172e35" strokeWidth="4" />
        <path d="M239 21H271V45H239Z" fill="white" stroke="#172e35" strokeWidth="2" />
        <path d="M239 21h8v8h8v8h8v-8h-8v-8h8v8h8v8h-8v8h-8v-8h-8v8h-8v-8h8v-8h-8Z" fill="#172e35" />
      </>;
    case "freezing":
      return <>
        <circle cx="127" cy="46" r="39" fill="#7cd6ff" fillOpacity=".28" stroke="#b3ebff" strokeWidth="2.5" strokeDasharray="4 5" />
        <Car x={127} />
        <circle cx="196" cy="46" r="16" fill="#d5f3ff" stroke="#365b72" strokeWidth="2" />
        <path d="M192 40V52M200 40V52" stroke="#215676" strokeWidth="4" />
        <Measure x={252} y={46} text={label("s")} />
      </>;
  }
}

export function Flow5Scene(props: SceneProps) {
  return <svg viewBox="0 0 320 92" width="100%" aria-hidden="true" focusable="false"
    style={{ display: "block" }} strokeLinecap="round" strokeLinejoin="round">
    <Road divided={props.rule === "lane_invasion"} />
    <Diagram {...props} />
  </svg>;
}
