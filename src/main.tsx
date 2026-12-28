import '@fontsource-variable/dm-sans/index.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import App from './App';

// Native status bar and safe-area handling are configured in capacitor.config.ts.
createRoot(document.getElementById('root')!).render(<App />);
