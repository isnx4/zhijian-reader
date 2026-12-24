import '@fontsource-variable/noto-serif-sc';
import '@fontsource-variable/noto-sans-sc';
import './styles/base.css';
import './styles/library.css';
import './styles/reader.css';
import './styles/overlays.css';
import { createRoot } from 'react-dom/client';
import { installNativeBridge } from './lib/native-bridge';
import App from './App';

installNativeBridge();

createRoot(document.getElementById('root')!).render(<App />);
