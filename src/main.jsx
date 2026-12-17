import React from 'react';
import { createRoot } from 'react-dom/client';

import App from './App.jsx';
import './styles.css';

import { initWixAutoHeight } from './wixAutoHeight.js';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

/*
  Measure the entire tournament landing page,
  including the FAQ section and footer.
*/

initWixAutoHeight('#root');