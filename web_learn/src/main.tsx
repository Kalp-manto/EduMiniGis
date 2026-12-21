import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ImageZoomProvider } from './components/ImageLightbox.tsx';
import './styles/global.css';
import './styles/flow.css';
import './styles/ppt.css';
import './styles/blue-theme.css';
import './styles/frontier.css';
import './styles/drawer-adapt.css';
import './styles/image-lightbox.css';
import './styles/ai-settings.css';
import './styles/hickory.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ImageZoomProvider>
      <App />
    </ImageZoomProvider>
  </StrictMode>,
);
