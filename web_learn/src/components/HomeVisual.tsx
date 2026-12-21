/** 首页主视觉：行政区划、水系、道路与居民点逐层叠合的蓝图式地图。 */
export function HomeVisual() {
  return (
    <div className="home-visual" aria-label="GIS 图层叠合示意：行政区、水系、道路和居民点组成地图" role="img">
      <div className="home-visual-topline">
        <span>GIS / LAYER STACK</span>
        <span className="home-visual-live"><i />DATA VIEW</span>
      </div>

      <svg className="home-map" viewBox="0 0 560 430" fill="none" aria-hidden="true">
        <defs>
          <pattern id="home-grid-small" width="28" height="28" patternUnits="userSpaceOnUse">
            <path d="M28 0H0V28" stroke="#dce8f4" strokeWidth="0.8" />
          </pattern>
          <pattern id="home-grid-large" width="112" height="112" patternUnits="userSpaceOnUse">
            <rect width="112" height="112" fill="url(#home-grid-small)" />
            <path d="M112 0H0V112" stroke="#c5d7e9" strokeWidth="1" />
          </pattern>
          <linearGradient id="home-area" x1="110" y1="80" x2="440" y2="350" gradientUnits="userSpaceOnUse">
            <stop stopColor="#eaf3ff" />
            <stop offset="1" stopColor="#d5e7fb" />
          </linearGradient>
          <linearGradient id="home-scan" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#1f6feb" stopOpacity="0" />
            <stop offset="0.82" stopColor="#1f6feb" stopOpacity="0.1" />
            <stop offset="1" stopColor="#1f6feb" stopOpacity="0.34" />
          </linearGradient>
          <clipPath id="home-region-clip">
            <path d="M112 105 245 62 398 91 470 196 424 326 286 374 142 327 76 214Z" />
          </clipPath>
        </defs>

        <rect x="20" y="20" width="520" height="370" fill="url(#home-grid-large)" />
        <path d="M20 54H54M20 20V54M540 356V390H506" stroke="#8da9c6" strokeWidth="1.5" />
        <path d="M506 20H540V54M20 356V390H54" stroke="#8da9c6" strokeWidth="1.5" />

        <g className="home-map-region">
          <path
            d="M112 105 245 62 398 91 470 196 424 326 286 374 142 327 76 214Z"
            fill="url(#home-area)"
            stroke="#1f6feb"
            strokeWidth="2"
          />
          <g clipPath="url(#home-region-clip)">
            <path d="M238 60 220 158 244 242 222 374M74 202 176 190 220 158M220 158 340 174 468 196M244 242 356 258 438 316" stroke="#7fa7d4" strokeWidth="1.4" strokeDasharray="7 5" />

            <path className="home-river-halo" d="M92 320C154 280 164 238 214 218S294 190 326 146 390 108 452 92" stroke="#a9d4ff" strokeWidth="15" strokeLinecap="round" />
            <path className="home-river" d="M92 320C154 280 164 238 214 218S294 190 326 146 390 108 452 92" stroke="#58a6ff" strokeWidth="3" strokeLinecap="round" />

            <path d="M78 258 164 244 244 252 330 222 456 238" stroke="#fff" strokeWidth="10" strokeLinecap="round" />
            <path className="home-road" d="M78 258 164 244 244 252 330 222 456 238" stroke="#1557b0" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M178 72 194 154 244 252 278 366" stroke="#fff" strokeWidth="8" strokeLinecap="round" />
            <path className="home-road" d="M178 72 194 154 244 252 278 366" stroke="#1557b0" strokeWidth="2" strokeLinecap="round" />

            <g className="home-settlements" fill="#1557b0">
              <rect x="232" y="238" width="14" height="14" />
              <rect x="323" y="210" width="11" height="11" />
              <rect x="154" y="232" width="10" height="10" />
              <rect x="374" y="225" width="12" height="12" />
            </g>
            <g className="home-settlement-rings" fill="none" stroke="#1f6feb">
              <rect x="226" y="232" width="26" height="26" />
              <rect x="318" y="205" width="21" height="21" />
            </g>

            <g className="home-map-labels" fill="#1557b0" fontFamily="Microsoft YaHei, sans-serif" fontSize="11">
              <text x="252" y="250">居民点</text>
              <text x="332" y="139">水系</text>
              <text x="342" y="216">道路</text>
              <text x="126" y="146">行政区界</text>
            </g>

            <g className="home-scan-group">
              <rect x="60" y="40" width="430" height="86" fill="url(#home-scan)" />
              <path className="home-scan-line" d="M60 126H490" stroke="#1f6feb" strokeWidth="1.5" />
              <path d="M60 120v12M490 120v12" stroke="#1f6feb" strokeWidth="1.5" />
            </g>
          </g>
        </g>

        <g className="home-crosshair" stroke="#1f6feb">
          <path d="M470 196h22M481 185v22" />
          <circle cx="481" cy="196" r="17" strokeOpacity="0.35" />
        </g>

        <g fontFamily="Bahnschrift, Consolas, monospace" fontSize="10" fill="#5b6b7f">
          <text x="34" y="40">X 055</text>
          <text x="34" y="55">Y 118</text>
          <text x="448" y="382">GRID 40m</text>
        </g>
      </svg>

      <div className="home-layer-chip chip-boundary">
        <span className="layer-chip-index">01</span>
        <span className="layer-chip-swatch" />
        <span>行政界线</span>
        <i>VECTOR</i>
      </div>
      <div className="home-layer-chip chip-water">
        <span className="layer-chip-index">02</span>
        <span className="layer-chip-swatch" />
        <span>水系网络</span>
        <i>LINE</i>
      </div>
      <div className="home-layer-chip chip-point">
        <span className="layer-chip-index">03</span>
        <span className="layer-chip-swatch" />
        <span>居民点</span>
        <i>POINT</i>
      </div>

      <div className="home-visual-footer">
        <span>输入 / 管理 / 查询 / 分析 / 输出</span>
        <span className="home-visual-blink">GIS</span>
      </div>
    </div>
  );
}
