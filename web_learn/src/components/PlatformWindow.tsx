/**
 * 平台抽屉：从页面左侧拉出 MiniGIS，整页高度，层级高于顶栏、目录与 AI 面板
 *
 * 契约（与 MiniGIS 侧 src/teachingBridge 对应）：
 *   - iframe 首次打开后常驻，关闭只隐藏，不卸载、不换 src，避免刷新丢图层；
 *   - 只下发预置：打开页签、载入示例数据、切底图、定位；不触发任何分析计算，
 *     学生必须自己在平台里点执行；
 *   - 消息只发给 PLATFORM_ORIGIN，回信也校验 origin 与 iframe 的 contentWindow。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { PLATFORM_ORIGIN, PLATFORM_URL } from '../config.ts';
import { GuideOverlay, type PlatformAnchorRect } from './GuideOverlay.tsx';
import { guideFor } from '../guide/steps.ts';
import { hickoryBridge, type HickoryPlatformProgress } from '../lib/hickoryBridge.ts';

interface Props {
  open: boolean;
  sectionId: string;
  onOpen: () => void;
  onClose: () => void;
}

interface PresetStep {
  action: 'open-analysis' | 'load-sample' | 'switch-basemap' | 'zoom-location' | 'open-case';
  slots: Record<string, unknown>;
  label: string;
}

interface SectionPreset {
  title: string;
  steps: PresetStep[];
  /** 预置做不到、需要学生手动完成的项；不要假装能预置 */
  notes?: string[];
}

/** 按教材小节准备平台：只摆状态与数据，不执行分析 */
const SECTION_PRESETS: Record<string, SectionPreset> = {
  s5: {
    title: '准备「新安江泄漏事故排查」：载入建德 5 套数据并定位到事故点',
    steps: [
      { action: 'open-analysis', slots: { analysisTool: 'dem' }, label: '打开地形面板' },
      {
        action: 'load-sample',
        slots: {
          datasetIds: [
            'jiande-dem-30m',
            'jiande-landcover-2020',
            'jiande-study-area',
            'jiande-river-main',
            'jiande-leak-sites',
          ],
        },
        label: '载入高程、地表覆盖、研究区、主河道线与情景点位（7 点）',
      },
      { action: 'switch-basemap', slots: { basemapId: 'esri-imagery' }, label: '切换卫星影像底图' },
      {
        action: 'zoom-location',
        slots: { lat: 29.4725, lng: 119.2963, zoom: 13, regionName: '建德事故点' },
        label: '定位到事故点',
      },
    ],
    notes: [
      '高程与地表覆盖载入后，请把栅格透明度调到 40%～60%，否则会盖住河道与点位。',
      '任务链没有预置：预置只能开面板、载数据、切底图、定位。请到平台「任务链」手动打开「建德泄漏排查」；教学模式看不到入口时，按任务卡手动操作。',
      '符号化（排查范围半透明红、河道蓝线、敏感点分类）必须自己设，预置不支持。',
    ],
  },
  s6: {
    title: '准备「人口密度分级设色」：载入一份完全 AI 生成的中国人口测试数据',
    steps: [
      {
        action: 'load-sample',
        slots: { datasetIds: ['china-population-ai-test'] },
        label: '载入中国人口 AI 模拟测试数据（非真实统计）',
      },
      { action: 'switch-basemap', slots: { basemapId: 'nasa-blue-marble' }, label: '切换自然色卫星影像底图' },
      {
        action: 'zoom-location',
        slots: { lat: 35, lng: 105, zoom: 4, regionName: '中国全图' },
        label: '定位到中国全图',
      },
    ],
    notes: [
      '本数据的人口与密度完全由 AI/程序生成，只用于测试，不是真实人口统计；制图与出图时必须保留这一说明。',
      '分级字段为 density_ai_test；请手动选择 Jenks、级数与色带，预置不会执行分析或符号化。',
      '面的默认填充透明度为 45%，可在符号面板调到 80%～100%。',
    ],
  },
  s7: {
    title: '准备「乐山三江汇流洪水风险」：载入乐山 9 套数据并定位到三江汇流',
    steps: [
      { action: 'open-analysis', slots: { analysisTool: 'disaster' }, label: '打开灾害评估面板' },
      {
        action: 'load-sample',
        slots: {
          datasetIds: [
            'leshan-dem-30m',
            'leshan-landcover-2020',
            'leshan-study-area',
            'leshan-admin',
          ],
        },
        label: '载入高程、2020 地表覆盖、研究区与行政区',
      },
      {
        action: 'load-sample',
        slots: {
          datasetIds: [
            'leshan-river-main',
            'leshan-settlements',
            'leshan-residential',
            'leshan-roads',
            'leshan-flood-ref-points',
          ],
        },
        label: '载入主河道、居民点、建成区、道路与洪水参考点',
      },
      { action: 'switch-basemap', slots: { basemapId: 'esri-imagery' }, label: '切换卫星影像底图' },
      {
        action: 'zoom-location',
        slots: { lat: 29.57, lng: 103.75, zoom: 10, regionName: '乐山三江汇流' },
        label: '定位到研究区',
      },
    ],
    notes: [
      '高程与地表覆盖载入后，请把栅格透明度调到 40%～60%，否则会盖住河道与承灾体。',
      '任务链没有预置：预置只能开面板、载数据、切底图、定位。请手动到「任务链」打开「洪水淹没与风险」；教学模式看不到入口时，按任务卡在灾害评估面板逐步操作，结论一样。',
      '深度分级方法/级数、分级设色、风险配色、面填充不透明度、符号化与图例自定义条目都不能预置，必须自己设；图例可在布局视图「图例 → 自定义图例条目」手动新增，含「无数据（灰）」预设。',
      '本情景为 30 m DEM + HAND 的静态情景模拟，未经实测水文资料率定，不是洪水预报；也不能复现「百年一遇」。',
      '凤洲岛没有落点（OSM 与公开资料均无可用坐标）；洪水参考点 7 个已随预置载入，第 8 屏要用它核对受淹结论；承灾体统计只覆盖 OSM 居民点、建成区、道路与参考点，不是官方普查；无堤防高程与灾损曲线。',
    ],
  },
  s8: {
    title: '准备「山核桃种植区调查」：打开山核桃情景任务，载入调查区边界、DEM、土地利用与土壤数据并定位到天目山调查区',
    steps: [
      { action: 'open-case', slots: { caseSlug: 'tianmu-hickory' }, label: '打开山核桃情景任务' },
      { action: 'open-analysis', slots: { analysisTool: 'plant' }, label: '打开植物生态分析面板' },
      {
        action: 'load-sample',
        slots: {
          datasetIds: [
            'tianmu-study-area',
            'dem-hangzhou-tianmu',
            'tianmu-landuse-2020',
            'tianmu-soil-type-sim',
            'tianmu-soil-texture-sim',
          ],
        },
        label: '载入调查区边界、DEM、土地利用、模拟土壤类型与质地',
      },
      { action: 'switch-basemap', slots: { basemapId: 'esri-imagery' }, label: '切换卫星影像底图' },
      {
        action: 'zoom-location',
        slots: { lat: 30.3828, lng: 119.5337, zoom: 11, regionName: '天目山山核桃调查区' },
        label: '定位到山核桃调查区',
      },
    ],
    notes: [
      '预置只负责打开情景、摆好面板与数据，不会自动执行坡度、坡向、因子生成、加权叠加或掩膜分析。',
      '九幕任务按平台剧情面板逐步推进；小山问答可在平台点击小山作答，也可直接在教学站本页问答卡作答，两边会自动同步。',
      '若只想直接加载数据，也可手动到「数据 → 示例数据」加载调查区边界、杭州天目山 DEM、天目山地区土地利用类型、天目山模拟土壤类型与质地。',
    ],
  },
  s9: {
    title: '准备「上海五角场咖啡店选址」：打开选址分析面板，载入 8 份 OpenStreetMap 整理的教学情景数据并定位到五角场—大学路片区',
    steps: [
      { action: 'open-analysis', slots: { analysisTool: 'siting' }, label: '打开选址分析面板' },
      {
        action: 'load-sample',
        slots: {
          datasetIds: [
            'wjc-osm-study-area',
            'wjc-osm-parcels',
            'wjc-osm-roads',
            'wjc-osm-metro',
            'wjc-osm-competitors',
            'wjc-osm-demand',
            'wjc-osm-residential',
            'wjc-osm-restricted',
          ],
        },
        label: '载入研究区、候选地块、道路、地铁站、现有门店、需求点、居住区与限制区（OpenStreetMap 整理）',
      },
      { action: 'switch-basemap', slots: { basemapId: 'nasa-blue-marble' }, label: '切换自然色卫星影像底图' },
      {
        action: 'zoom-location',
        slots: { lat: 31.3012, lng: 121.5063, zoom: 14, regionName: '五角场—大学路片区' },
        label: '定位到五角场—大学路片区',
      },
    ],
    notes: [
      '本情景数据基于 OpenStreetMap（© OpenStreetMap contributors，ODbL 许可）公开数据整理，租金、户数等属性为教学估算值，仅用于教学测试与检索参考，不作为真实开店或工程依据。',
      '预置只负责打开选址分析面板、载入数据、切底图与定位，不会自动配置规则或运行分析；学生需要在面板中自行设置属性筛选、限制条件、适宜条件与最小面积。',
      '推荐参数：属性筛选 land_use 属于 商业,办公；限制条件：现有咖啡/奶茶店 200 m、水域与绿地限制区 0 m；适宜条件：地铁站 600 m（权重 30，必需，最小覆盖度 0.5）、主干道 150 m（权重 20）、需求点 400 m（权重 30）、居住区 400 m（权重 20）；最小面积 1.0 公顷。',
      '运行后点击「结果加入图层」，再进入布局视图添加标题、图例、比例尺与指北针，并注明数据来源“© OpenStreetMap contributors，ODbL；教学整理版本”。',
    ],
  },
};

const PRESET_TIMEOUT_MS = 8000;
/** 载入示例数据要下载并解析 GeoJSON/DEM，给更长的等待时间 */
const LOAD_SAMPLE_TIMEOUT_MS = 30000;

export function PlatformWindow({ open, sectionId, onOpen, onClose }: Props) {
  // 首次打开后保持挂载：关闭只隐藏，iframe 不卸载、不换 src
  const [mounted, setMounted] = useState(false);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const pendingRef = useRef(new Map<string, (ok: boolean, message: string) => void>());

  // 操作引导：遮罩与步骤都在教学站，平台只上报锚点与点击
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideAnchors, setGuideAnchors] = useState<Record<string, PlatformAnchorRect>>({});
  const [guideViewport, setGuideViewport] = useState<{ w: number; h: number } | null>(null);
  const [guideClick, setGuideClick] = useState<{ id: string; at: number } | null>(null);
  const [presetDoneAt, setPresetDoneAt] = useState(0);
  const guideSteps = guideFor(sectionId);

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  /* 把真实抽屉宽度同步为全站布局变量；首页/前沿页也据此让位。 */
  useEffect(() => {
    const root = document.documentElement;
    const drawer = document.getElementById('platform-drawer');
    if (!open) {
      delete root.dataset.learnPlatform;
      delete root.dataset.learnSpace;
      root.style.setProperty('--platform-w', '0px');
      root.style.setProperty('--learn-space', '100vw');
      return;
    }
    if (!drawer) return;

    const update = () => {
      const width = Math.round(drawer.getBoundingClientRect().width);
      const remaining = window.innerWidth - width;
      const docked = window.innerWidth >= 1181;
      root.style.setProperty('--platform-w', docked ? `${width}px` : '0px');
      root.style.setProperty('--learn-space', docked ? `${Math.max(0, remaining)}px` : `${window.innerWidth}px`);
      root.dataset.learnPlatform = docked ? 'open' : 'covered';
      root.dataset.learnSpace = !docked ? 'covered' : remaining < 680 ? 'dense' : remaining < 900 ? 'compact' : 'wide';
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(drawer);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      delete root.dataset.learnPlatform;
      delete root.dataset.learnSpace;
      root.style.setProperty('--platform-w', '0px');
      root.style.setProperty('--learn-space', '100vw');
    };
  }, [open]);

  // 抽屉关闭或切章节时退出引导，避免遮罩停在旧步骤上
  useEffect(() => {
    if (!open) setGuideOpen(false);
  }, [open]);
  useEffect(() => {
    setGuideOpen(false);
  }, [sectionId]);
  useEffect(() => {
    if (guideOpen) return;
    setGuideAnchors({});
    setGuideViewport(null);
    setGuideClick(null);
  }, [guideOpen]);

  // 告诉平台开始/停止上报锚点；平台据此决定是否测量，不影响业务
  useEffect(() => {
    if (!guideOpen) return;
    const target = iframeRef.current?.contentWindow;
    if (!target) return;
    target.postMessage({ type: 'tms:guide-start', version: 1 }, PLATFORM_ORIGIN);
    return () => {
      target.postMessage({ type: 'tms:guide-stop', version: 1 }, PLATFORM_ORIGIN);
    };
  }, [guideOpen, mounted]);

  const revealAnchor = useCallback((anchorId: string) => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'tms:guide-reveal', version: 1, id: anchorId },
      PLATFORM_ORIGIN,
    );
  }, []);
  const closeGuide = useCallback(() => setGuideOpen(false), []);

  const sendPreset = useCallback((action: PresetStep['action'], slots: Record<string, unknown>) => {
    return new Promise<{ ok: boolean; message: string }>((resolve) => {
      const target = iframeRef.current?.contentWindow;
      if (!target) {
        resolve({ ok: false, message: '平台窗口还没打开' });
        return;
      }
      const id = `teach-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const timeout = action === 'load-sample' ? LOAD_SAMPLE_TIMEOUT_MS : PRESET_TIMEOUT_MS;
      const timer = window.setTimeout(() => {
        pendingRef.current.delete(id);
        resolve({ ok: false, message: '平台没有回应，可能还没加载完' });
      }, timeout);
      pendingRef.current.set(id, (ok, message) => {
        window.clearTimeout(timer);
        resolve({ ok, message });
      });
      target.postMessage(
        { type: 'tms:teach-preset', version: 1, id, action, slots },
        PLATFORM_ORIGIN,
      );
    });
  }, []);

  const sectionIdRef = useRef(sectionId);
  useEffect(() => {
    sectionIdRef.current = sectionId;
  }, [sectionId]);
  /** 记录平台抽屉打开时所在的小节：抽屉展开瞬间的布局重排可能让 activeId 短暂漂移 */
  const openedSectionRef = useRef(sectionId);
  useEffect(() => {
    if (open) openedSectionRef.current = sectionId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const lastSyncedSectionRef = useRef('');
  const focusInFlightRef = useRef(false);

  /** 平台就绪或切到山核桃小节时：先把平台切到山核桃情景，再请求进度并补发教学站作答 */
  const focusAndSync = useCallback(() => {
    if (focusInFlightRef.current) return;
    focusInFlightRef.current = true;
    const finish = () => {
      focusInFlightRef.current = false;
      hickoryBridge.onPlatformReady();
    };
    const wantsHickory =
      sectionIdRef.current === 's8' ||
      openedSectionRef.current === 's8' ||
      hickoryBridge.consumePlatformFocus();
    if (wantsHickory) {
      void sendPreset('open-case', { caseSlug: 'tianmu-hickory' }).then(finish, finish);
      return;
    }
    finish();
  }, [sendPreset]);

  // 注册山核桃同步通道：向 iframe 发消息由这里统一带上 PLATFORM_ORIGIN
  useEffect(() => {
    hickoryBridge.attachPlatform((message) => {
      const target = iframeRef.current?.contentWindow;
      if (!target) return false;
      target.postMessage(message, PLATFORM_ORIGIN);
      return true;
    });
    return () => hickoryBridge.attachPlatform(null);
  }, []);

  useEffect(() => {
    if (!connected || lastSyncedSectionRef.current === sectionId) return;
    lastSyncedSectionRef.current = sectionId;
    focusAndSync();
  }, [connected, sectionId, focusAndSync]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== PLATFORM_ORIGIN) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as {
        type?: string;
        id?: string;
        ok?: boolean;
        message?: string;
        at?: number;
        viewport?: { w: number; h: number };
        anchors?: Array<{ id: string; x: number; y: number; w: number; h: number }>;
        questionId?: string;
        optionId?: string;
        verdict?: string;
        correct?: boolean;
        attempts?: number;
      } | null;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'tms:teach-ready') {
        setConnected(true);
        lastSyncedSectionRef.current = sectionIdRef.current;
        focusAndSync();
        return;
      }
      if (data.type === 'tms:hickory-progress') {
        setConnected(true);
        hickoryBridge.receiveProgress(data as unknown as HickoryPlatformProgress);
        return;
      }
      if (data.type === 'tms:hickory-answer-result') {
        hickoryBridge.receiveAnswerResult(data);
        return;
      }
      if (data.type === 'tms:teach-ack' && typeof data.id === 'string') {
        const resolve = pendingRef.current.get(data.id);
        if (resolve) {
          pendingRef.current.delete(data.id);
          resolve(Boolean(data.ok), data.message ?? '');
        }
        return;
      }
      if (data.type === 'tms:guide-anchors' && Array.isArray(data.anchors) && data.viewport) {
        const next: Record<string, PlatformAnchorRect> = {};
        for (const item of data.anchors) {
          if (!item || typeof item.id !== 'string' || next[item.id]) continue;
          next[item.id] = { x: item.x, y: item.y, w: item.w, h: item.h };
        }
        setGuideAnchors(next);
        setGuideViewport(data.viewport);
        return;
      }
      if (data.type === 'tms:guide-click' && typeof data.id === 'string') {
        setGuideClick({ id: data.id, at: typeof data.at === 'number' ? data.at : Date.now() });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [focusAndSync]);

  const runPreset = async () => {
    const preset = SECTION_PRESETS[sectionId];
    if (!preset || busy) return;
    setBusy(true);
    setStatus('正在按这一节准备平台……');
    const lines: string[] = [];
    let allOk = true;
    for (const step of preset.steps) {
      const result = await sendPreset(step.action, step.slots);
      lines.push(`${result.ok ? '[完成]' : '[未完成]'} ${step.label}${result.ok ? '' : `（${result.message}）`}`);
      setStatus(lines.join('\n'));
      if (!result.ok) {
        allOk = false;
        break;
      }
    }
    setBusy(false);
    // 只有全部预置步骤成功才发完成信号，供引导自动进入下一步
    if (allOk && lines.length === preset.steps.length) setPresetDoneAt(Date.now());
  };

  const preset = SECTION_PRESETS[sectionId];

  return (
    <>
      <button
        type="button"
        className={`platform-tab${open ? ' is-open' : ''}`}
        onClick={onOpen}
        aria-expanded={open}
        aria-controls="platform-drawer"
        title="从左侧拉开地理信息平台"
        data-guide-anchor="host-open-platform"
      >
        <span className="platform-tab-arrow" aria-hidden="true">
          →
        </span>
        <span className="platform-tab-text">地理信息平台</span>
        <span className="platform-tab-sub">MiniGIS · 拉动打开</span>
      </button>

      <section
        id="platform-drawer"
        className={`platform-window${open ? ' is-open' : ''}`}
        aria-hidden={!open}
        inert={!open}
        aria-label="地理信息平台"
        data-guide-anchor="host-drawer"
      >
        <header className="platform-head">
          <div className="platform-title">
            <span className="platform-dot" />
            <span>地理信息平台</span>
            <span className={`platform-state${connected ? ' on' : ''}`}>
              {connected ? '已连接' : '等待平台加载'}
            </span>
          </div>
          <div className="platform-actions">
            {preset && guideSteps.length > 0 && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setGuideOpen(true)}
                disabled={!connected}
                data-guide-anchor="host-guide"
                title="逐步高亮平台里的按键与区域；可随时按 Esc 退出"
              >
                操作引导
              </button>
            )}
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => void runPreset()}
              disabled={!connected || busy || !preset}
              data-guide-anchor="host-prepare"
            >
              {busy ? '准备中…' : '按这一节准备平台'}
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onClose}>
              收起到左侧
            </button>
          </div>
        </header>

        {preset && (
          <div className="platform-hint">
            <p>{preset.title}。这里只把数据和面板摆好，具体操作请自己在地图窗口里点。</p>
            {preset.notes && (
              <ul className="platform-hint-notes">
                {preset.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {status && <pre className="platform-status">{status}</pre>}

        <div className="platform-frame" data-guide-anchor="host-frame">
          {mounted && (
            <iframe
              ref={iframeRef}
              src={PLATFORM_URL}
              title="地理信息平台"
              allow="clipboard-read; clipboard-write; fullscreen"
            />
          )}
        </div>
      </section>

      {guideOpen && open && guideSteps.length > 0 && (
        <GuideOverlay
          steps={guideSteps}
          anchors={guideAnchors}
          viewport={guideViewport}
          frameRef={iframeRef}
          lastClick={guideClick}
          presetDoneAt={presetDoneAt}
          onReveal={revealAnchor}
          onClose={closeGuide}
        />
      )}
    </>
  );
}
