import type { FrontierDirection } from '../../content/frontier.ts';

/** 页首数据地球：经纬网、轨道与四类数据节点均为几何示意图。 */
export function FrontierGlobe() {
  return (
    <div className="frontier-globe-wrap" aria-hidden="true">
      <div className="frontier-globe-hud top-left">EO / LIVE / MODEL</div>
      <div className="frontier-globe-hud top-right">SPACE + TIME</div>
      <svg className="frontier-globe" viewBox="0 0 560 500" fill="none">
        <defs>
          <radialGradient id="globe-fill" cx="38%" cy="30%" r="72%">
            <stop stopColor="#eaf4ff" />
            <stop offset="0.62" stopColor="#cfe4fb" />
            <stop offset="1" stopColor="#9fc5ec" />
          </radialGradient>
          <linearGradient id="globe-orbit" x1="90" y1="90" x2="480" y2="420">
            <stop stopColor="#1f6feb" stopOpacity="0.1" />
            <stop offset="0.5" stopColor="#1f6feb" stopOpacity="0.8" />
            <stop offset="1" stopColor="#58a6ff" stopOpacity="0.15" />
          </linearGradient>
          <pattern id="globe-dots" width="12" height="12" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="#1f6feb" fillOpacity="0.22" />
          </pattern>
          <clipPath id="globe-clip">
            <circle cx="280" cy="250" r="142" />
          </clipPath>
        </defs>

        <path className="globe-orbit orbit-a" d="M75 252c0-92 92-166 205-166s205 74 205 166-92 166-205 166S75 344 75 252Z" stroke="url(#globe-orbit)" strokeWidth="1.4" strokeDasharray="7 7" />
        <ellipse className="globe-orbit orbit-b" cx="280" cy="250" rx="226" ry="82" transform="rotate(-24 280 250)" stroke="#8fb7e3" strokeWidth="1.2" />
        <ellipse className="globe-orbit orbit-c" cx="280" cy="250" rx="72" ry="218" transform="rotate(32 280 250)" stroke="#b5cee8" strokeWidth="1" strokeDasharray="3 8" />

        <circle cx="280" cy="250" r="158" stroke="#b7d0ea" strokeWidth="1" />
        <circle cx="280" cy="250" r="142" fill="url(#globe-fill)" stroke="#1f6feb" strokeWidth="2" />
        <g clipPath="url(#globe-clip)">
          <rect x="138" y="108" width="284" height="284" fill="url(#globe-dots)" />
          <ellipse cx="280" cy="250" rx="62" ry="142" stroke="#5b94cf" strokeOpacity="0.65" strokeWidth="1.2" />
          <ellipse cx="280" cy="250" rx="112" ry="142" stroke="#5b94cf" strokeOpacity="0.45" strokeWidth="1" />
          <ellipse cx="280" cy="250" rx="142" ry="48" stroke="#5b94cf" strokeOpacity="0.55" strokeWidth="1.1" />
          <ellipse cx="280" cy="250" rx="142" ry="96" stroke="#5b94cf" strokeOpacity="0.35" strokeWidth="1" />
          <path d="M154 208c38 12 62-18 92-6s42 44 76 38 44-30 86-16M150 292c34-20 62-4 88 12s54 10 76-8 54-18 88 2" stroke="#1557b0" strokeOpacity="0.55" strokeWidth="1.5" />
          <path className="globe-scan" d="M132 250h296" stroke="#1f6feb" strokeWidth="2" />
        </g>

        <g className="globe-node node-a">
          <rect x="421" y="104" width="10" height="10" fill="#1f6feb" />
          <path d="M431 109h42" stroke="#1f6feb" />
          <text x="478" y="113" fill="#1557b0" fontSize="10" fontFamily="Bahnschrift, monospace">AI</text>
        </g>
        <g className="globe-node node-b">
          <rect x="82" y="318" width="9" height="9" fill="#58a6ff" />
          <path d="M91 322h42" stroke="#58a6ff" />
          <text x="48" y="342" fill="#5b6b7f" fontSize="9" fontFamily="Bahnschrift, monospace">SENSOR</text>
        </g>
        <g className="globe-node node-c">
          <circle cx="426" cy="352" r="5" fill="#1557b0" />
          <circle cx="426" cy="352" r="13" stroke="#1f6feb" strokeOpacity="0.35" />
          <path d="M413 352h-34" stroke="#1f6feb" strokeDasharray="3 3" />
        </g>

        <g fill="#5b6b7f" fontFamily="Bahnschrift, monospace" fontSize="9">
          <text x="38" y="66">LAT 30.35 / LON 119.43</text>
          <text x="414" y="442">FRAME 01—04</text>
        </g>
        <path d="M38 78v-16h16M522 426v16h-16" stroke="#1f6feb" strokeWidth="1.5" />
      </svg>
      <div className="globe-chip chip-ai"><span>01</span>遥感智能解译</div>
      <div className="globe-chip chip-cloud"><span>02</span>云端时空目录</div>
      <div className="globe-chip chip-live"><span>03</span>实时感知服务</div>
    </div>
  );
}

function FlowArrow() {
  return (
    <svg className="frontier-flow-arrow" width="30" height="12" viewBox="0 0 30 12" aria-hidden="true">
      <path d="M0 6h27M22 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

/** 每个方向的轻量结构图，避免把外部案例图误当成本站生成的数据图。 */
export function DirectionDiagram({ kind }: { kind: FrontierDirection['diagram'] }) {
  if (kind === 'geoai') {
    return (
      <div className="direction-diagram diagram-geoai">
        <div className="diagram-label"><span>PROCESS</span>多时相影像到专题结果</div>
        <div className="geoai-flow">
          <div className="image-stack" aria-hidden="true">
            <div className="image-tile tile-1"><i /><i /><i /></div>
            <div className="image-tile tile-2"><i /><i /><i /></div>
            <div className="image-tile tile-3"><i /><i /><i /></div>
          </div>
          <FlowArrow />
          <div className="neural-box" aria-hidden="true">
            {[0, 1, 2].map((col) => (
              <span key={col} className={`neural-col col-${col}`}>
                {[0, 1, 2].map((row) => <i key={row} />)}
              </span>
            ))}
          </div>
          <FlowArrow />
          <div className="result-grid" aria-hidden="true">
            {Array.from({ length: 16 }, (_, i) => <i key={i} className={`r-${(i * 7) % 4}`} />)}
          </div>
        </div>
        <div className="diagram-captions"><span>HLS / Sentinel</span><span>预训练 + 本地微调</span><span>分类 / 变化检测</span></div>
        <p className="diagram-note">输出需要独立样本、地面资料与误差报告复核。</p>
      </div>
    );
  }

  if (kind === 'twin') {
    return (
      <div className="direction-diagram diagram-twin">
        <div className="diagram-label"><span>LAYERS</span>三维基底到情景推演</div>
        <div className="twin-stack" aria-hidden="true">
          <div className="twin-layer layer-model"><span>模拟模型 / WHAT-IF</span><i /></div>
          <div className="twin-layer layer-live"><span>实时状态 / SENSORS</span><i /></div>
          <div className="twin-layer layer-base"><span>三维基底 / TERRAIN + OBJECTS</span><i /></div>
          <div className="twin-pulse" />
        </div>
        <div className="twin-legend"><span>静态地形与建筑</span><span>动态观测</span><span>预测与不确定性</span></div>
        <p className="diagram-note">只有三维显示，不能直接称为可模拟、可更新的数字孪生。</p>
      </div>
    );
  }

  if (kind === 'cloud') {
    return (
      <div className="direction-diagram diagram-cloud">
        <div className="diagram-label"><span>DISCOVERY</span>按空间、时间与资产查询</div>
        <div className="cloud-query">
          <div className="cloud-query-head"><i />SPATIOTEMPORAL CATALOG</div>
          <dl>
            <div><dt>空间范围</dt><dd>bbox / intersects</dd></div>
            <div><dt>时间范围</dt><dd>datetime</dd></div>
            <div><dt>资产类型</dt><dd>optical / SAR / DEM</dd></div>
            <div><dt>访问方式</dt><dd>HTTP / cloud URL</dd></div>
          </dl>
          <div className="cloud-result"><span>STAC Item</span><code>Feature + datetime + assets</code></div>
        </div>
        <div className="cloud-path" aria-hidden="true"><i /><i /><i /></div>
        <p className="diagram-note">目录解决“找到并访问”，不替代辐射校正、云筛查与可比性检查。</p>
      </div>
    );
  }

  return (
    <div className="direction-diagram diagram-realtime">
      <div className="diagram-label"><span>EVENT STREAM</span>观测、传输、查询与复核</div>
      <div className="realtime-flow">
        {['水位 / 雨量', '设备与位置', '时间与单位', '地图与查询'].map((label, i) => (
          <div className="realtime-node" key={label}>
            <span>0{i + 1}</span>
            <strong>{label}</strong>
            {i < 3 && <FlowArrow />}
          </div>
        ))}
      </div>
      <div className="realtime-track" aria-hidden="true"><i /></div>
      <div className="realtime-quality">
        <span>缺测标记</span><span>异常复核</span><span>延迟记录</span><span>实测 / 模拟分开</span>
      </div>
      <p className="diagram-note">数据流示意，不包含真实监测数值或预警阈值。</p>
    </div>
  );
}

export function CitationLinks({ ids }: { ids: number[] }) {
  return (
    <span className="citation-links" aria-label="参考资料编号">
      {ids.map((id) => (
        <a key={id} href={`#source-${id}`} aria-label={`查看参考资料 ${id}`}>[{id}]</a>
      ))}
    </span>
  );
}
