import React from 'react';

// 等值线选项状态类型
export interface IsolineOptionsState {
  interval: number;
  showAdvancedSettings: boolean;
  enablePreSmoothing: boolean;
  preSmoothingKernel: 3 | 5 | 7;
  enableVectorSmoothing: boolean;
  smoothingIterations: 1 | 2 | 3;
  enableSimplification: boolean;
  simplificationAlgo: 'visvalingam' | 'douglas-peucker';
  simplificationEpsilon: number;
}

// 预设类型
export interface Preset {
  name: string;
  interval: number;
  enablePreSmoothing: boolean;
  preSmoothingKernel: 3 | 5 | 7;
  enableVectorSmoothing: boolean;
  smoothingIterations: 1 | 2 | 3;
  enableSimplification: boolean;
  simplificationAlgo: 'visvalingam' | 'douglas-peucker';
  simplificationEpsilon: number;
}

// 组件属性
interface IsolineControlsProps {
  options: IsolineOptionsState;
  onChange: (options: IsolineOptionsState) => void;
  onGenerate: () => void;
  fieldName: string;
  unit?: string;
}

// 默认选项
export const defaultIsolineOptions: IsolineOptionsState = {
  interval: 100,
  showAdvancedSettings: false,
  enablePreSmoothing: false,
  preSmoothingKernel: 3,
  enableVectorSmoothing: false,
  smoothingIterations: 2,
  enableSimplification: false,
  simplificationAlgo: 'visvalingam',
  simplificationEpsilon: 0.5
};

// 快速预设
export function getQuickPresets(fieldName: string): Preset[] {
  const baseInterval = fieldName === 'precipitation' ? 50 : 200;
  const standardInterval = fieldName === 'precipitation' ? 25 : 100;
  const fineInterval = fieldName === 'precipitation' ? 10 : 50;
  
  return [
    {
      name: '快速',
      interval: baseInterval,
      enablePreSmoothing: false,
      preSmoothingKernel: 3,
      enableVectorSmoothing: false,
      smoothingIterations: 2,
      enableSimplification: true,
      simplificationAlgo: 'visvalingam',
      simplificationEpsilon: 1.0
    },
    {
      name: '标准',
      interval: standardInterval,
      enablePreSmoothing: false,
      preSmoothingKernel: 3,
      enableVectorSmoothing: false,
      smoothingIterations: 2,
      enableSimplification: true,
      simplificationAlgo: 'visvalingam',
      simplificationEpsilon: 0.5
    },
    {
      name: '精细',
      interval: fineInterval,
      enablePreSmoothing: true,
      preSmoothingKernel: 3,
      enableVectorSmoothing: false,
      smoothingIterations: 2,
      enableSimplification: false,
      simplificationAlgo: 'visvalingam',
      simplificationEpsilon: 0.5
    }
  ];
}

// 主组件
export default function IsolineControls({
  options,
  onChange,
  onGenerate,
  fieldName,
  unit = ''
}: IsolineControlsProps) {
  const presets = getQuickPresets(fieldName);
  
  const applyPreset = (preset: Preset) => {
    onChange({
      ...options,
      interval: preset.interval,
      enablePreSmoothing: preset.enablePreSmoothing,
      preSmoothingKernel: preset.preSmoothingKernel,
      enableVectorSmoothing: preset.enableVectorSmoothing,
      smoothingIterations: preset.smoothingIterations,
      enableSimplification: preset.enableSimplification,
      simplificationAlgo: preset.simplificationAlgo,
      simplificationEpsilon: preset.simplificationEpsilon
    });
  };
  
  const updateOption = (key: keyof IsolineOptionsState, value: any) => {
    onChange({ ...options, [key]: value });
  };
  
  return (
    <div className="space-y-3">
      <div>
        <label className="block text-sm font-medium text-on-surface mb-1">
          等值线间隔
        </label>
        <div className="flex items-center gap-2">
          <input
            type="number"
            value={options.interval}
            onChange={(e) => updateOption('interval', Math.max(1, parseInt(e.target.value) || 1))}
            className="flex-1 px-3 py-2 border border-outline-variant rounded-md focus:outline-none focus:ring-2 focus:ring-primary"
            min="1"
          />
          <span className="text-sm text-on-surface-variant">{unit}</span>
        </div>
      </div>
      
      {/* 快捷预设 */}
      <div className="flex gap-2">
        {presets.map((preset, idx) => (
          <button
            key={idx}
            onClick={() => applyPreset(preset)}
            className="flex-1 px-3 py-2 text-sm font-medium bg-surface-container text-on-surface rounded-md hover:bg-surface-container-high transition"
          >
            {preset.name}
          </button>
        ))}
      </div>
      
      {/* 高级设置 */}
      <div>
        <button
          onClick={() => updateOption('showAdvancedSettings', !options.showAdvancedSettings)}
          className="flex items-center gap-2 text-sm text-primary hover:text-primary/80"
        >
          <span>{options.showAdvancedSettings ? '▼' : '▶'}</span>
          高级设置
        </button>
        
        {options.showAdvancedSettings && (
          <div className="mt-3 pl-4 border-l-2 border-outline-variant space-y-3">
            {/* DEM 预平滑 */}
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={options.enablePreSmoothing}
                  onChange={(e) => updateOption('enablePreSmoothing', e.target.checked)}
                  className="rounded"
                />
                <span className="text-sm">启用 DEM 预平滑</span>
              </label>
              {options.enablePreSmoothing && (
                <select
                  value={options.preSmoothingKernel}
                  onChange={(e) => updateOption('preSmoothingKernel', parseInt(e.target.value) as 3 | 5 | 7)}
                  className="px-2 py-1 border border-outline-variant rounded text-sm"
                >
                  <option value={3}>3×3</option>
                  <option value={5}>5×5</option>
                  <option value={7}>7×7</option>
                </select>
              )}
            </div>
            
            {/* 矢量平滑 */}
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={options.enableVectorSmoothing}
                  onChange={(e) => updateOption('enableVectorSmoothing', e.target.checked)}
                  className="rounded"
                />
                <span className="text-sm">启用矢量平滑</span>
              </label>
              {options.enableVectorSmoothing && (
                <select
                  value={options.smoothingIterations}
                  onChange={(e) => updateOption('smoothingIterations', parseInt(e.target.value) as 1 | 2 | 3)}
                  className="px-2 py-1 border border-outline-variant rounded text-sm"
                >
                  <option value={1}>1次</option>
                  <option value={2}>2次</option>
                  <option value={3}>3次</option>
                </select>
              )}
            </div>
            
            {/* 简化 */}
            <div className="space-y-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={options.enableSimplification}
                  onChange={(e) => updateOption('enableSimplification', e.target.checked)}
                  className="rounded"
                />
                <span className="text-sm">启用简化</span>
              </label>
              
              {options.enableSimplification && (
                <div className="flex items-center gap-2">
                  <select
                    value={options.simplificationAlgo}
                    onChange={(e) => updateOption('simplificationAlgo', e.target.value as 'visvalingam' | 'douglas-peucker')}
                    className="flex-1 px-2 py-1 border border-outline-variant rounded text-sm"
                  >
                    <option value="visvalingam">Visvalingam</option>
                    <option value="douglas-peucker">Douglas-Peucker</option>
                  </select>
                  <input
                    type="number"
                    value={options.simplificationEpsilon}
                    onChange={(e) => updateOption('simplificationEpsilon', parseFloat(e.target.value))}
                    step="0.1"
                    min="0.1"
                    max="2.0"
                    className="w-20 px-2 py-1 border border-outline-variant rounded text-sm"
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      
      {/* 生成按钮 */}
      <button
        onClick={onGenerate}
        className="w-full py-2 px-4 bg-primary text-white font-medium rounded-md hover:bg-primary/90 transition"
      >
        生成{fieldName === 'precipitation' ? '等降水量' : '等高'}线
      </button>
    </div>
  );
}
