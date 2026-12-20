import '@xyflow/react/dist/style.css';
import { createRoot } from 'react-dom/client';
import './style.css';
import './styles/tooltip.css';
import { installTooltips } from './lib/tooltip';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);
installTooltips();
