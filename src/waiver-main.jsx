import React from 'react';
import { createRoot } from 'react-dom/client';
import WaiverForm from './WaiverForm.jsx';

createRoot(document.getElementById('waiver-form')).render(
  <React.StrictMode>
    <WaiverForm />
  </React.StrictMode>
);
