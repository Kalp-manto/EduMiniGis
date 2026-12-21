import { useCallback, useEffect, useState } from 'react';
import { loadPosition, type SavedPosition } from './lib/readingPosition.ts';
import { Home } from './components/Home.tsx';
import { FlowReader } from './components/FlowReader.tsx';
import { FrontierPage } from './components/frontier/FrontierPage.tsx';
import { PlatformWindow } from './components/PlatformWindow.tsx';

type View = 'home' | 'reader' | 'frontier';

export default function App() {
  const [view, setView] = useState<View>('home');
  const [start, setStart] = useState<{ index: number; resume: boolean }>({
    index: 0,
    resume: false,
  });
  const [saved, setSaved] = useState<SavedPosition | null>(null);
  const [globalPlatformOpen, setGlobalPlatformOpen] = useState(false);

  useEffect(() => {
    setSaved(loadPosition());
  }, [view]);

  const scrollToTop = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const openReader = useCallback((index: number, resume = false) => {
    // 从拓展页或首页深处进入时先回到顶部；FlowReader 随后会定位到指定小节。
    setGlobalPlatformOpen(false);
    scrollToTop();
    setStart({ index, resume });
    setView('reader');
  }, [scrollToTop]);

  const openFrontier = useCallback(() => {
    setGlobalPlatformOpen(false);
    scrollToTop();
    setView('frontier');
  }, [scrollToTop]);

  const goHome = useCallback(() => {
    setGlobalPlatformOpen(false);
    scrollToTop();
    setView('home');
  }, [scrollToTop]);

  if (view === 'home') {
    return (
      <>
        <Home
          saved={saved}
          onStart={(index) => openReader(index)}
          onResume={() => openReader(0, true)}
          onOpenFrontier={openFrontier}
          onOpenPlatform={() => setGlobalPlatformOpen(true)}
        />
        <PlatformWindow
          open={globalPlatformOpen}
          sectionId="s1"
          onOpen={() => setGlobalPlatformOpen(true)}
          onClose={() => setGlobalPlatformOpen(false)}
        />
      </>
    );
  }

  if (view === 'frontier') {
    return (
      <>
        <FrontierPage
          onHome={goHome}
          onReadTextbook={() => openReader(0)}
          onOpenPlatform={() => setGlobalPlatformOpen(true)}
        />
        <PlatformWindow
          open={globalPlatformOpen}
          sectionId="s1"
          onOpen={() => setGlobalPlatformOpen(true)}
          onClose={() => setGlobalPlatformOpen(false)}
        />
      </>
    );
  }

  return (
    <>
      <FlowReader
        initialIndex={start.index}
        resume={start.resume}
        onHome={goHome}
      />
    </>
  );
}
