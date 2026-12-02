'use client';

import { useEffect } from 'react';
import { supabase } from '../../lib/supabase';

const ID_KEY = 'dainty_visitor_id';
const DAY_KEY = 'dainty_visit_day';

function lagosToday() {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function newId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Counts each visitor once per day for the Dainty dashboard. Sends one tiny request at most per day. */
export default function VisitTracker() {
  useEffect(() => {
    try {
      const path = window.location.pathname || '/';
      if (path.startsWith('/admin')) return;
      if (navigator.webdriver) return;
      const today = lagosToday();
      if (localStorage.getItem(DAY_KEY) === today) return;
      let id = localStorage.getItem(ID_KEY);
      if (!id) {
        id = newId();
        localStorage.setItem(ID_KEY, id);
      }
      supabase.rpc('record_visit', { p_visitor: id, p_path: path }).then(({ error }) => {
        if (!error) localStorage.setItem(DAY_KEY, today);
      });
    } catch {
      // Counting visitors must never affect the shop
    }
  }, []);
  return null;
}
