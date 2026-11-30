import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CheckPage } from './check/CheckPage';
import './styles/app.css';

const container = document.getElementById('root');
if (!container) throw new Error('#root 요소가 없습니다.');

createRoot(container).render(
  <StrictMode>
    <CheckPage />
  </StrictMode>,
);
