import React from 'react';
import { createRoot } from 'react-dom/client';

import WaiverForm from './WaiverForm.jsx';

import { initWixAutoHeight } from './wixAutoHeight.js';

createRoot(document.getElementById('waiver-form')).render(
  <React.StrictMode>
    <WaiverForm />
  </React.StrictMode>
);

/*
  Measure the entire waiver page,
  including the static legal text,
  terms and conditions, signature form,
  and registration button.

  Do not measure only #waiver-form.
*/

initWixAutoHeight('main');