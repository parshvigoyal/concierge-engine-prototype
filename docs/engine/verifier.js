// Answer verifier: every goal must be addressed, and every number, time or
// price in the reply must appear in the evidence or the property facts.
// This is the guard that stops the bot from inventing facts.
import { normalize } from './text.js';

const CLAIM_RX = /(₹\s?[\d,]+|\b\d{1,2}:\d{2}\s?(?:am|pm)?\b|\b\d+(?:\.\d+)?\s?(?:km|min|minutes|hours?|days?)\b)/gi;

function claimKey(s) {
  return normalize(s).replace(/[\s,]/g, '').replace(/^0/, '');
}

export function verifyAnswer({ parts, goals, evidence, facts, allowed = [] }) {
  const issues = [];
  const missingGoalIds = [];
  const addressed = new Set(parts.map((p) => p.goalId).filter(Boolean));
  for (const g of goals) {
    if (!addressed.has(g.id)) {
      missingGoalIds.push(g.id);
      issues.push(`Goal "${g.request}" was not addressed.`);
    }
  }

  const corpus = new Set();
  const addClaims = (text) => {
    for (const m of String(text).matchAll(CLAIM_RX)) corpus.add(claimKey(m[0]));
  };
  for (const e of evidence) addClaims(e.content);
  for (const v of Object.values(facts ?? {})) addClaims(v);
  for (const a of allowed) addClaims(a);

  const unsupportedClaims = [];
  const text = parts.filter((p) => p.checkClaims !== false).map((p) => p.text).join('\n');
  for (const m of text.matchAll(CLAIM_RX)) {
    const key = claimKey(m[0]);
    if (!corpus.has(key)) unsupportedClaims.push(m[0]);
  }
  if (unsupportedClaims.length) issues.push(`Unsupported claims: ${unsupportedClaims.join(', ')}`);

  return { passed: issues.length === 0, issues, missingGoalIds, unsupportedClaims };
}
