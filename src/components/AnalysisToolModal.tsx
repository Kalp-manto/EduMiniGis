import React from 'react';
import { ThemedIcon, type FlatIconName } from '../ui/FlatIcon';
import { Z } from '../utils/zLayers';

interface AnalysisToolModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectTool: (tool: 'analysis' | 'transform' | 'disaster' | 'attributes' | 'symbol' | 'dem' | 'terrain' | 'precipitation' | 'hydrology' | 'raster' | 'plant' | 'siting') => void;
}

interface AnalysisTool {
  id: 'analysis' | 'transform' | 'disaster' | 'attributes' | 'symbol' | 'dem' | 'terrain' | 'precipitation' | 'hydrology' | 'raster' | 'plant' | 'siting';
  icon: string;
  /** 扁平皮肤对应的单色 SVG 图标 */
  iconName: FlatIconName;
  title: string;
  description: string;
  color: string;
}

const analysisTools: AnalysisTool[] = [
  {
    id: 'analysis',
    icon: '📊',
    iconName: 'analysis',
    title: '空间分析',
    description: '几何操作、缓冲区分析、空间插值、通用等值线等',
    color: 'bg-primary'
  },
  {
    id: 'transform',
    icon: '🧭',
    iconName: 'compass',
    title: '投影与变换',
    description: '地理配准、投影校验、坐标系重投影',
    color: 'bg-primary'
  },
  {
    id: 'disaster',
    icon: '⚠️',
    iconName: 'warning',
    title: '灾害评估',
    description: '洪水淹没与风险区划、地质灾害与滑坡易发性',
    color: 'bg-primary'
  },
  {
    id: 'attributes',
    icon: '📋',
    iconName: 'list',
    title: '属性表',
    description: '查看和编辑要素属性',
    color: 'bg-primary'
  },
  {
    id: 'symbol',
    icon: '🎨',
    iconName: 'symbol',
    title: '符号化',
    description: '设置要素和图层样式',
    color: 'bg-primary'
  },
  {
    id: 'dem',
    icon: '🗻',
    iconName: 'mountain',
    title: 'DEM 分析',
    description: '高程分析、地形可视化、剖面分析',
    color: 'bg-primary'
  },
  {
    id: 'terrain',
    icon: '📐',
    iconName: 'terrain',
    title: '坡度坡向分析',
    description: '由 DEM 计算坡度（度/百分比）与坡向（八方位），结果可入库',
    color: 'bg-primary'
  },
  {
    id: 'precipitation',
    icon: '🌧️',
    iconName: 'rain',
    title: '降水分析',
    description: '降水插值、等降水量线、区域统计',
    color: 'bg-primary'
  },
  {
    id: 'raster',
    icon: '🧱',
    iconName: 'raster',
    title: '栅格分析',
    description: '栅格属性查看、像元点查、重分类、加权叠加',
    color: 'bg-primary'
  },
  {
    id: 'plant',
    icon: '🌿',
    iconName: 'leaf',
    title: '植物生态分析',
    description: '气候回归+地形因子 → AHP加权叠加 → Jenks综合区划',
    color: 'bg-primary'
  },
  {
    id: 'hydrology',
    icon: '💧',
    iconName: 'water',
    title: '水文分析',
    description: '填洼、流向、流量、河网、集水区、河网矢量化',
    color: 'bg-primary'
  },
  {
    id: 'siting',
    icon: '📍',
    iconName: 'map',
    title: '选址分析',
    description: '限制条件排除、适宜条件加权评分、面积筛选与候选地块排序',
    color: 'bg-primary'
  }
];

export default function AnalysisToolModal({ isOpen, onClose, onSelectTool }: AnalysisToolModalProps) {
  if (!isOpen) return null;

  const handleToolClick = (toolId: AnalysisTool['id']) => {
    onSelectTool(toolId);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 flex items-center justify-center"
      style={{ zIndex: Z.MODAL }}
      data-guide-anchor="analysis-tool-modal"
    >
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-on-surface/55 backdrop-blur-sm"
        onClick={onClose}
      />
      
      {/* Modal */}
      <div
        className="relative bg-surface rounded-lg shadow-dialog max-w-2xl w-full mx-4 max-h-[80vh] overflow-y-auto"
        data-ui-dialog="true"
      >
        {/* Header */}
        <div
          className="analysis-tool-modal-header sticky top-0 bg-surface border-b border-outline-variant p-4 flex items-center justify-between z-10"
          data-ui-dialog-header="true"
        >
          <div>
            <h2 className="text-xl font-bold text-on-surface">分析工具</h2>
            <p className="text-sm text-on-surface-variant mt-1">选择要使用的分析工具</p>
          </div>
          <button
            onClick={onClose}
            className="text-on-surface-variant hover:text-primary transition-colors text-2xl leading-none"
          >
            ×
          </button>
        </div>

        {/* Content */}
        <div className="analysis-tool-modal-body p-6">
          <div className="analysis-tool-modal-grid grid grid-cols-1 md:grid-cols-2 gap-4">
            {analysisTools.map(tool => (
              <button
                key={tool.id}
                onClick={() => handleToolClick(tool.id)}
                data-guide-anchor={`analysis-tool-${tool.id}`}
                className="analysis-tool-card group relative overflow-hidden rounded-lg bg-surface-container-high hover:bg-surface-container-highest transition-all duration-200 p-4 text-left"
              >
                {/* Hover tint */}
                <div className={`absolute inset-0 ${tool.color} opacity-0 group-hover:opacity-10 transition-opacity`} />
                
                <div className="relative flex items-start gap-3">
                  <div className="analysis-tool-icon text-3xl flex-shrink-0 text-on-surface-variant">
                    <ThemedIcon name={tool.iconName} emoji={tool.icon} size={24} />
                  </div>
                  <div className="flex-1">
                    <h3 className="text-lg font-semibold text-on-surface mb-1">{tool.title}</h3>
                    <p className="text-sm text-on-surface-variant group-hover:text-on-surface">{tool.description}</p>
                  </div>
                  <div className="text-on-surface-variant group-hover:text-primary transition-colors text-xl">
                    →
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Footer hint */}
          <div className="mt-6 p-3 bg-surface-container rounded-lg">
            <p className="text-xs text-on-surface-variant text-center">
              <ThemedIcon name="info" emoji="💡" size={13} className="inline-block align-[-2px] mr-1" />
              提示：选择工具后将打开对应的分析面板
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
