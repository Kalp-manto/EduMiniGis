/**
 * SampleRegionTable - 常规数据的分级筛选表格
 *
 * 只展示“全国 / 省 / 市”的名称与行政区代码，不加载、不绘制任何地图，
 * 也不包含任何边界几何或坐标。点击表格行即可筛选右侧常规数据列表。
 */
import { useEffect, useMemo, useState } from 'react';
import type {
  SampleCitySelection,
  SampleProvince,
  SampleProvinceSelection,
} from './sampleRegionTypes';

export interface SampleRegionTableProps {
  provinces: SampleProvince[];
  selectedProvince: SampleProvinceSelection | null;
  selectedCity: SampleCitySelection | null;
  nationalCount: number;
  loading?: boolean;
  onSelectProvince: (province: SampleProvinceSelection | null) => void;
  onSelectCity: (city: SampleCitySelection | null) => void;
}

interface VisibleProvince extends SampleProvince {
  visibleCities: SampleProvince['cities'];
}

function rowButtonClass(selected: boolean): string {
  return `w-full rounded px-1.5 py-1 text-left transition-colors ${
    selected
      ? 'bg-primary text-primary-foreground'
      : 'text-on-surface hover:bg-surface-container-high hover:text-primary'
  }`;
}

export default function SampleRegionTable({
  provinces,
  selectedProvince,
  selectedCity,
  nationalCount,
  loading = false,
  onSelectProvince,
  onSelectCity,
}: SampleRegionTableProps) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  // 选中某个省份时自动展开其下属城市，方便继续下钻。
  useEffect(() => {
    if (!selectedProvince) return;
    setExpanded((previous) => {
      if (previous.has(selectedProvince.code)) return previous;
      const next = new Set(previous);
      next.add(selectedProvince.code);
      return next;
    });
  }, [selectedProvince]);

  const normalizedQuery = query.trim().toLowerCase();

  const visibleProvinces = useMemo<VisibleProvince[]>(() => {
    const list: VisibleProvince[] = [];
    for (const province of provinces) {
      if (!normalizedQuery) {
        list.push({ ...province, visibleCities: province.cities });
        continue;
      }
      const provinceMatched =
        province.name.toLowerCase().includes(normalizedQuery) ||
        province.code.includes(normalizedQuery);
      const matchedCities = province.cities.filter(
        (city) =>
          city.name.toLowerCase().includes(normalizedQuery) ||
          city.code.toLowerCase().includes(normalizedQuery),
      );
      if (!provinceMatched && matchedCities.length === 0) continue;
      list.push({
        ...province,
        visibleCities: provinceMatched && matchedCities.length === 0 ? province.cities : matchedCities,
      });
    }
    return list;
  }, [provinces, normalizedQuery]);

  const toggleProvince = (code: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const isNationalSelected = !selectedProvince && !selectedCity;

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface" data-sample-region-table="true">
      <div className="shrink-0 border-b border-outline-variant px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-on-surface">全国 / 省 / 市分级筛选</h3>
            <p className="mt-0.5 text-[11px] leading-relaxed text-on-surface-variant">
              仅列出行政区名称与代码，用于筛选常规数据；不含任何地图、边界几何或坐标。
            </p>
          </div>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="筛选省 / 市名称或代码"
            aria-label="筛选省份或城市名称"
            className="w-44 rounded border border-outline-variant bg-surface-container-low px-2 py-1.5 text-xs text-on-surface placeholder:text-on-surface-variant/70 focus:border-primary focus:outline-none sm:w-52"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 bg-surface-container-low text-[11px] text-on-surface-variant">
            <tr>
              <th scope="col" className="border-b border-outline-variant px-3 py-2 font-medium">
                地区
              </th>
              <th scope="col" className="w-14 border-b border-outline-variant px-2 py-2 font-medium">
                级别
              </th>
              <th scope="col" className="w-28 border-b border-outline-variant px-2 py-2 font-medium">
                可用数据
              </th>
              <th scope="col" className="w-14 border-b border-outline-variant px-2 py-2 font-medium">
                筛选
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              data-region-row="true"
              data-region-level="national"
              data-region-code="000000"
              className={isNationalSelected ? 'bg-primary/10' : 'hover:bg-surface-container-low'}
            >
              <td className="border-b border-outline-variant/70 px-3 py-1.5">
                <button
                  type="button"
                  aria-pressed={isNationalSelected}
                  onClick={() => onSelectProvince(null)}
                  className={rowButtonClass(isNationalSelected)}
                >
                  <span className="font-medium">全国</span>
                  <span className="ml-1.5 text-[10px] text-on-surface-variant">全部地区</span>
                </button>
              </td>
              <td className="border-b border-outline-variant/70 px-2 py-1.5 text-on-surface-variant">全国</td>
              <td className="border-b border-outline-variant/70 px-2 py-1.5 text-on-surface-variant">
                {loading ? '读取中…' : `${nationalCount} 条`}
              </td>
              <td className="border-b border-outline-variant/70 px-2 py-1.5 text-on-surface-variant">
                {isNationalSelected ? '已选' : '—'}
              </td>
            </tr>

            {visibleProvinces.map((province) => {
              const provinceSelected = selectedProvince?.code === province.code && !selectedCity;
              const isExpanded =
                expanded.has(province.code) || Boolean(normalizedQuery) || provinceSelected;
              const hasCities = province.visibleCities.length > 0;
              return (
                <FragmentRow
                  key={province.code}
                  province={province}
                  provinceSelected={provinceSelected}
                  isExpanded={isExpanded}
                  hasCities={hasCities}
                  selectedCity={selectedCity}
                  onToggle={() => toggleProvince(province.code)}
                  onSelectProvince={() =>
                    onSelectProvince({ code: province.code, name: province.name })
                  }
                  onSelectCity={(city) =>
                    onSelectCity({
                      code: city.code,
                      name: city.name,
                      provinceCode: province.code,
                      provinceName: province.name,
                    })
                  }
                />
              );
            })}

            {visibleProvinces.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-xs text-on-surface-variant">
                  没有匹配的省份或城市，试试更短的关键词。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="shrink-0 border-t border-outline-variant px-4 py-2 text-[11px] leading-relaxed text-on-surface-variant">
        点击“全国 / 省 / 市”即可筛选右侧常规数据；当前为纯表格筛选，不显示任何地图。
      </div>
    </div>
  );
}

function FragmentRow({
  province,
  provinceSelected,
  isExpanded,
  hasCities,
  selectedCity,
  onToggle,
  onSelectProvince,
  onSelectCity,
}: {
  province: VisibleProvince;
  provinceSelected: boolean;
  isExpanded: boolean;
  hasCities: boolean;
  selectedCity: SampleCitySelection | null;
  onToggle: () => void;
  onSelectProvince: () => void;
  onSelectCity: (city: SampleProvince['cities'][number]) => void;
}) {
  return (
    <>
      <tr
        data-region-row="true"
        data-region-level="province"
        data-region-code={province.code}
        className={provinceSelected ? 'bg-primary/10' : 'hover:bg-surface-container-low'}
      >
        <td className="border-b border-outline-variant/70 px-3 py-1.5">
          <div className="flex items-center gap-1">
            {hasCities ? (
              <button
                type="button"
                onClick={onToggle}
                aria-label={`${isExpanded ? '收起' : '展开'}${province.name}下属城市`}
                aria-expanded={isExpanded}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] text-on-surface-variant hover:bg-surface-container-high hover:text-primary"
              >
                {isExpanded ? '▾' : '▸'}
              </button>
            ) : (
              <span className="h-5 w-5 shrink-0" aria-hidden="true" />
            )}
            <button
              type="button"
              aria-pressed={provinceSelected}
              onClick={onSelectProvince}
              className={rowButtonClass(provinceSelected)}
            >
              <span className="font-medium">{province.name}</span>
              <span className="ml-1.5 font-mono text-[10px] text-on-surface-variant">
                {province.code}
              </span>
              {hasCities && (
                <span className="ml-1.5 text-[10px] text-on-surface-variant">
                  {province.visibleCities.length} 个市
                </span>
              )}
            </button>
          </div>
        </td>
        <td className="border-b border-outline-variant/70 px-2 py-1.5 text-on-surface-variant">省</td>
        <td className="border-b border-outline-variant/70 px-2 py-1.5 text-on-surface-variant">
          {province.availableCount} 条
          {province.localCount > 0 ? (
            <span className="block text-[10px]">本省专属 {province.localCount}</span>
          ) : null}
        </td>
        <td className="border-b border-outline-variant/70 px-2 py-1.5 text-on-surface-variant">
          {provinceSelected ? '已选' : '—'}
        </td>
      </tr>

      {isExpanded &&
        province.visibleCities.map((city) => {
          const citySelected = selectedCity?.code === city.code;
          return (
            <tr
              key={`${province.code}:${city.code}`}
              data-region-row="true"
              data-region-level="city"
              data-region-code={city.code}
              data-region-province={province.code}
              className={citySelected ? 'bg-primary/10' : 'hover:bg-surface-container-low'}
            >
              <td className="border-b border-outline-variant/50 py-1 pl-9 pr-3">
                <button
                  type="button"
                  aria-pressed={citySelected}
                  onClick={() => onSelectCity(city)}
                  className={rowButtonClass(citySelected)}
                >
                  <span>{city.name}</span>
                  <span className="ml-1.5 font-mono text-[10px] text-on-surface-variant">
                    {city.code}
                  </span>
                </button>
              </td>
              <td className="border-b border-outline-variant/50 px-2 py-1 text-on-surface-variant">市</td>
              <td className="border-b border-outline-variant/50 px-2 py-1 text-on-surface-variant">—</td>
              <td className="border-b border-outline-variant/50 px-2 py-1 text-on-surface-variant">
                {citySelected ? '已选' : '—'}
              </td>
            </tr>
          );
        })}

      {isExpanded && !hasCities && (
        <tr>
          <td colSpan={4} className="border-b border-outline-variant/50 py-1.5 pl-9 pr-3 text-[11px] text-on-surface-variant">
            暂无下属市级名称清单
          </td>
        </tr>
      )}
    </>
  );
}
