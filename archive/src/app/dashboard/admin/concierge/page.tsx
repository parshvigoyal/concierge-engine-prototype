'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/shared/supabase/supabase';
import AdminSubpageHeader from '@/components/admin/AdminSubpageHeader';
import {
  Loader2, Plus, Trash2, ChevronUp, ChevronDown, X, Save, MessageSquare,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

// ─── Types ─────────────────────────────────────────────────────────────────────

type PropertyRow = {
  id: string;
  name: string;
  concierge_enabled: boolean;
};

type TopicRow = {
  id: string;
  property_id: string;
  topic_key: string;
  section_title: string;
  list_title: string;
  list_description: string | null;
  faq_question: string;
  regex_patterns: string[];
  related_topic_keys: string[];
  sort_order: number;
};

type TopicDraft = {
  topic_key: string;
  section_title: string;
  list_title: string;
  list_description: string;
  faq_question: string;
  regex_patterns: string[];
  related_topic_keys: string[];
};

// ─── Constants ─────────────────────────────────────────────────────────────────

const SECTION_PRESETS = [
  'Activities',
  'Food & Dining',
  'Getting Here',
  'Wellness & Spa',
  'Essentials',
];

const EMPTY_DRAFT: TopicDraft = {
  topic_key: '',
  section_title: SECTION_PRESETS[0],
  list_title: '',
  list_description: '',
  faq_question: '',
  regex_patterns: [],
  related_topic_keys: [],
};

function slugify(str: string): string {
  return str.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}

// ─── Page ───────────────────────────────────────────────────────────────────────

export default function ConciergePage() {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [properties, setProperties] = useState<PropertyRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [topics, setTopics] = useState<TopicRow[]>([]);
  const [editing, setEditing] = useState<{ topic: TopicDraft; id?: string } | null>(null);
  const [regexInput, setRegexInput] = useState('');

  const selectedProp = properties.find(p => p.id === selectedId) ?? null;

  // ─── Auth + load properties ──────────────────────────────────────────────────

  useEffect(() => {
    async function init() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { router.push('/auth'); return; }

      const { data: mems } = await supabase
        .from('org_memberships')
        .select('org_id, role')
        .eq('user_id', session.user.id);

      const typedMems = (mems ?? []) as Array<{ org_id: string; role: string }>;
      if (!typedMems.length) { router.push('/dashboard'); return; }

      const ownedOrManaged = typedMems.filter(m => m.role === 'owner' || m.role === 'manager');
      if (!ownedOrManaged.length) { router.push('/dashboard'); return; }

      const orgIds = ownedOrManaged.map(m => m.org_id);

      const { data: props } = await supabase
        .from('properties')
        .select('id, name, concierge_enabled')
        .in('org_id', orgIds)
        .order('name', { ascending: true });

      const propList = (props ?? []) as PropertyRow[];
      setProperties(propList);
      if (propList.length) setSelectedId(propList[0].id);
      setLoading(false);
    }
    init().catch(console.error);
  }, [router]);

  // ─── Load topics when property changes ───────────────────────────────────────

  useEffect(() => {
    if (!selectedId) { setTopics([]); return; }
    supabase
      .from('property_concierge_topics')
      .select('*')
      .eq('property_id', selectedId)
      .order('sort_order', { ascending: true })
      .then(({ data }: { data: unknown }) => setTopics((data as TopicRow[]) ?? []));
  }, [selectedId]);

  // ─── Toggle concierge_enabled ────────────────────────────────────────────────

  async function toggleConcierge() {
    if (!selectedProp) return;
    const next = !selectedProp.concierge_enabled;
    await supabase.from('properties').update({ concierge_enabled: next }).eq('id', selectedProp.id);
    setProperties(prev => prev.map(p => p.id === selectedProp.id ? { ...p, concierge_enabled: next } : p));
  }

  // ─── Reorder ─────────────────────────────────────────────────────────────────

  async function moveTopic(id: string, dir: 'up' | 'down') {
    const idx = topics.findIndex(t => t.id === id);
    if (idx === -1) return;
    const newIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (newIdx < 0 || newIdx >= topics.length) return;

    const updated = [...topics];
    [updated[idx], updated[newIdx]] = [updated[newIdx], updated[idx]];
    const patched = updated.map((t, i) => ({ ...t, sort_order: i + 1 }));
    setTopics(patched);

    await Promise.all([
      supabase.from('property_concierge_topics').update({ sort_order: patched[idx].sort_order }).eq('id', patched[idx].id),
      supabase.from('property_concierge_topics').update({ sort_order: patched[newIdx].sort_order }).eq('id', patched[newIdx].id),
    ]);
  }

  // ─── Delete ──────────────────────────────────────────────────────────────────

  async function deleteTopic(id: string) {
    await supabase.from('property_concierge_topics').delete().eq('id', id);
    setTopics(prev => prev.filter(t => t.id !== id));
  }

  // ─── Open editor ─────────────────────────────────────────────────────────────

  function openAdd() {
    setRegexInput('');
    setEditing({ topic: { ...EMPTY_DRAFT } });
  }

  function openEdit(t: TopicRow) {
    setRegexInput('');
    setEditing({
      id: t.id,
      topic: {
        topic_key: t.topic_key,
        section_title: t.section_title,
        list_title: t.list_title,
        list_description: t.list_description ?? '',
        faq_question: t.faq_question,
        regex_patterns: [...t.regex_patterns],
        related_topic_keys: [...t.related_topic_keys],
      },
    });
  }

  // ─── Save ────────────────────────────────────────────────────────────────────

  async function saveTopic() {
    if (!editing || !selectedId) return;
    setSaving(true);
    const { topic, id } = editing;

    if (id) {
      await supabase.from('property_concierge_topics').update({
        topic_key: topic.topic_key,
        section_title: topic.section_title,
        list_title: topic.list_title,
        list_description: topic.list_description || null,
        faq_question: topic.faq_question,
        regex_patterns: topic.regex_patterns,
        related_topic_keys: topic.related_topic_keys,
      }).eq('id', id);
      setTopics(prev => prev.map(t => t.id === id ? { ...t, ...topic, list_description: topic.list_description || null } : t));
    } else {
      const sort_order = topics.length + 1;
      const { data } = await supabase
        .from('property_concierge_topics')
        .insert({
          property_id: selectedId,
          sort_order,
          ...topic,
          list_description: topic.list_description || null,
        })
        .select()
        .single();
      if (data) setTopics(prev => [...prev, data as TopicRow]);
    }

    setEditing(null);
    setSaving(false);
  }

  // ─── Regex helpers ────────────────────────────────────────────────────────────

  function addRegex() {
    const v = regexInput.trim();
    if (!v || !editing) return;
    setEditing(e => e ? { ...e, topic: { ...e.topic, regex_patterns: [...e.topic.regex_patterns, v] } } : null);
    setRegexInput('');
  }

  function removeRegex(i: number) {
    setEditing(e => e ? { ...e, topic: { ...e.topic, regex_patterns: e.topic.regex_patterns.filter((_, j) => j !== i) } } : null);
  }

  // ─── Loading ─────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: 'var(--background)' }}>
        <Loader2 className="w-8 h-8 animate-spin" style={{ color: 'var(--amber-oak)' }} />
      </div>
    );
  }

  // Group topics by section (preserving insertion order from sort_order)
  const sectionOrder: string[] = [];
  const sections: Record<string, TopicRow[]> = {};
  for (const t of topics) {
    if (!sections[t.section_title]) {
      sectionOrder.push(t.section_title);
      sections[t.section_title] = [];
    }
    sections[t.section_title].push(t);
  }

  // ─── Render ───────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen pb-32" style={{ backgroundColor: 'var(--background)' }}>
      <AdminSubpageHeader
        title="Concierge Topics"
        subtitle="WhatsApp guest menu per property"
        backHref="/dashboard/admin"
      />

      <main className="px-4 py-6 mx-auto max-w-xl space-y-5">

        {/* Property selector */}
        <div
          className="rounded-2xl p-4 shadow-sm"
          style={{ backgroundColor: 'var(--surface)', border: '0.5px solid var(--border)' }}
        >
          <p className="text-[10px] font-black uppercase tracking-widest mb-2" style={{ color: 'var(--text-tertiary)' }}>Property</p>
          {properties.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>No properties found for your account.</p>
          ) : (
            <select
              value={selectedId ?? ''}
              onChange={e => setSelectedId(e.target.value)}
              className="w-full rounded-xl px-3 py-2.5 text-sm font-medium"
              style={{
                backgroundColor: 'var(--input-bg)',
                border: '0.5px solid var(--input-border)',
                color: 'var(--input-text)',
              }}
            >
              {properties.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          )}
        </div>

        {selectedProp && (
          <>
            {/* Concierge toggle */}
            <div
              className="rounded-2xl p-4 shadow-sm"
              style={{ backgroundColor: 'var(--surface)', border: '0.5px solid var(--border)' }}
            >
              <div className="flex items-center gap-4">
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>Concierge Mode</p>
                  <p className="text-[11px] mt-0.5 leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>
                    Guests on WhatsApp get an interactive topic menu instead of the standard bot.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={selectedProp.concierge_enabled}
                  onClick={toggleConcierge}
                  className="relative shrink-0 w-11 h-6 rounded-full transition-colors"
                  style={{ backgroundColor: selectedProp.concierge_enabled ? 'var(--amber-oak)' : 'var(--border)' }}
                >
                  <span
                    className="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform"
                    style={{ transform: selectedProp.concierge_enabled ? 'translateX(20px)' : 'translateX(0)' }}
                  />
                </button>
              </div>
            </div>

            {/* Topic list */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <p className="text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5" style={{ color: 'var(--text-tertiary)' }}>
                  Topics
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md" style={{ backgroundColor: 'var(--border)', color: 'var(--text-tertiary)' }}>
                    {topics.length}/10
                  </span>
                </p>
                <button
                  onClick={openAdd}
                  disabled={topics.length >= 10}
                  className="flex items-center gap-1.5 text-[11px] font-bold px-3 py-1.5 rounded-lg disabled:opacity-40"
                  style={{ backgroundColor: 'var(--amber-oak)', color: '#fff' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add topic
                </button>
              </div>

              {topics.length === 0 ? (
                <div
                  className="rounded-2xl p-10 text-center"
                  style={{ backgroundColor: 'var(--surface)', border: '1px dashed var(--border)' }}
                >
                  <MessageSquare className="w-8 h-8 mx-auto mb-3 opacity-25" style={{ color: 'var(--text-secondary)' }} />
                  <p className="text-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>No topics yet</p>
                  <p className="text-[11px] mt-1" style={{ color: 'var(--text-tertiary)' }}>
                    Add topics to build the guest WhatsApp menu
                  </p>
                </div>
              ) : (
                <div className="space-y-0.5">
                  {sectionOrder.map(section => (
                    <div key={section}>
                      <p
                        className="text-[10px] font-black uppercase tracking-widest px-1 pt-4 pb-2"
                        style={{ color: 'var(--text-tertiary)' }}
                      >
                        {section}
                      </p>
                      <div className="space-y-1.5">
                        {sections[section].map(t => {
                          const globalIdx = topics.indexOf(t);
                          return (
                            <motion.div
                              key={t.id}
                              layout
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ type: 'spring', stiffness: 280, damping: 28 }}
                              className="rounded-xl p-3 flex items-center gap-2.5 shadow-sm"
                              style={{ backgroundColor: 'var(--surface)', border: '0.5px solid var(--border)' }}
                            >
                              {/* Reorder buttons */}
                              <div className="flex flex-col gap-0.5 shrink-0">
                                <button
                                  onClick={() => moveTopic(t.id, 'up')}
                                  disabled={globalIdx === 0}
                                  className="w-6 h-5 rounded flex items-center justify-center transition-opacity disabled:opacity-20"
                                  style={{ color: 'var(--text-tertiary)' }}
                                >
                                  <ChevronUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => moveTopic(t.id, 'down')}
                                  disabled={globalIdx === topics.length - 1}
                                  className="w-6 h-5 rounded flex items-center justify-center transition-opacity disabled:opacity-20"
                                  style={{ color: 'var(--text-tertiary)' }}
                                >
                                  <ChevronDown className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              {/* Content — tap to edit */}
                              <button
                                className="flex-1 min-w-0 text-left"
                                onClick={() => openEdit(t)}
                              >
                                <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                                  {t.list_title}
                                </p>
                                {t.list_description && (
                                  <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                                    {t.list_description}
                                  </p>
                                )}
                              </button>

                              {/* Delete */}
                              <button
                                onClick={() => {
                                  if (window.confirm(`Delete "${t.list_title}"?`)) deleteTopic(t.id);
                                }}
                                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 hover:opacity-70 transition-opacity"
                                style={{ color: 'var(--text-tertiary)' }}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </motion.div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {topics.length >= 10 && (
                <p className="text-[11px] mt-3 text-center" style={{ color: 'var(--text-tertiary)' }}>
                  WhatsApp List Messages support up to 10 rows — limit reached.
                </p>
              )}
            </div>
          </>
        )}
      </main>

      {/* ─── Topic editor bottom sheet ─────────────────────────────────────────── */}
      <AnimatePresence>
        {editing && (
          <>
            <motion.div
              key="backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setEditing(null)}
              className="fixed inset-0 z-40"
              style={{ backgroundColor: 'var(--backdrop)' }}
            />

            <motion.div
              key="sheet"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 300, damping: 30 }}
              className="fixed bottom-0 inset-x-0 z-50 rounded-t-3xl shadow-2xl flex flex-col mx-auto"
              style={{
                backgroundColor: 'var(--surface)',
                border: '0.5px solid var(--border)',
                maxHeight: '92dvh',
                maxWidth: '640px',
              }}
            >
              {/* Drag handle */}
              <div className="flex justify-center pt-3 pb-1 shrink-0">
                <div className="w-10 h-1 rounded-full" style={{ backgroundColor: 'var(--border)' }} />
              </div>

              {/* Sheet header */}
              <div
                className="flex items-center justify-between px-5 py-3 shrink-0"
                style={{ borderBottom: '0.5px solid var(--border)' }}
              >
                <p className="font-bold text-base" style={{ color: 'var(--text-primary)' }}>
                  {editing.id ? 'Edit topic' : 'New topic'}
                </p>
                <button
                  onClick={() => setEditing(null)}
                  className="p-1.5 rounded-lg"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable form */}
              <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">

                {/* Section */}
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest" style={{ color: 'var(--text-tertiary)' }}>
                    Section
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Activities"
                    value={editing.topic.section_title}
                    onChange={e => setEditing(ed => ed ? { ...ed, topic: { ...ed.topic, section_title: e.target.value } } : null)}
                    className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm"
                    style={{
                      backgroundColor: 'var(--input-bg)',
                      border: '0.5px solid var(--input-border)',
                      color: 'var(--input-text)',
                    }}
                  />
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {SECTION_PRESETS.map(s => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setEditing(ed => ed ? { ...ed, topic: { ...ed.topic, section_title: s } } : null)}
                        className="text-[10px] font-semibold px-2 py-0.5 rounded-md transition-colors"
                        style={{
                          backgroundColor: editing.topic.section_title === s ? 'rgba(192,154,107,0.18)' : 'var(--input-bg)',
                          color: editing.topic.section_title === s ? 'var(--amber-oak)' : 'var(--text-secondary)',
                          border: `0.5px solid ${editing.topic.section_title === s ? 'rgba(192,154,107,0.35)' : 'var(--input-border)'}`,
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Menu title */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[10px] font-black uppercase tracking-widest" style={{ color: 'var(--text-tertiary)' }}>
                      Menu Title
                    </label>
                    <span
                      className="text-[10px] font-semibold tabular-nums"
                      style={{ color: editing.topic.list_title.length > 24 ? 'rgb(239,68,68)' : 'var(--text-tertiary)' }}
                    >
                      {editing.topic.list_title.length}/24
                    </span>
                  </div>
                  <input
                    type="text"
                    maxLength={30}
                    placeholder="e.g. 🏊 Pool & Sports"
                    value={editing.topic.list_title}
                    onChange={e => {
                      const v = e.target.value;
                      setEditing(ed => ed ? {
                        ...ed,
                        topic: {
                          ...ed.topic,
                          list_title: v,
                          topic_key: ed.id ? ed.topic.topic_key : slugify(v),
                        },
                      } : null);
                    }}
                    className="w-full rounded-xl px-3 py-2.5 text-sm"
                    style={{
                      backgroundColor: 'var(--input-bg)',
                      border: '0.5px solid var(--input-border)',
                      color: 'var(--input-text)',
                    }}
                  />
                  <p className="text-[10px] mt-1" style={{ color: 'var(--text-tertiary)' }}>
                    WhatsApp caps list row titles at 24 characters
                  </p>
                </div>

                {/* Menu subtitle */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[10px] font-black uppercase tracking-widest" style={{ color: 'var(--text-tertiary)' }}>
                      Menu Subtitle <span className="font-normal normal-case">· optional</span>
                    </label>
                    <span
                      className="text-[10px] font-semibold tabular-nums"
                      style={{ color: (editing.topic.list_description?.length ?? 0) > 72 ? 'rgb(239,68,68)' : 'var(--text-tertiary)' }}
                    >
                      {editing.topic.list_description?.length ?? 0}/72
                    </span>
                  </div>
                  <input
                    type="text"
                    maxLength={80}
                    placeholder="e.g. Swimming pool, gym, sports academy"
                    value={editing.topic.list_description}
                    onChange={e => setEditing(ed => ed ? { ...ed, topic: { ...ed.topic, list_description: e.target.value } } : null)}
                    className="w-full rounded-xl px-3 py-2.5 text-sm"
                    style={{
                      backgroundColor: 'var(--input-bg)',
                      border: '0.5px solid var(--input-border)',
                      color: 'var(--input-text)',
                    }}
                  />
                </div>

                {/* Topic key */}
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest" style={{ color: 'var(--text-tertiary)' }}>
                    Topic Key <span className="font-normal normal-case">· unique slug</span>
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. pool"
                    value={editing.topic.topic_key}
                    onChange={e => setEditing(ed => ed ? { ...ed, topic: { ...ed.topic, topic_key: slugify(e.target.value) } } : null)}
                    className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm font-mono"
                    style={{
                      backgroundColor: 'var(--input-bg)',
                      border: '0.5px solid var(--input-border)',
                      color: 'var(--input-text)',
                    }}
                  />
                </div>

                {/* AI question */}
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest" style={{ color: 'var(--text-tertiary)' }}>
                    AI Question
                  </label>
                  <p className="text-[10px] mt-0.5 mb-1.5" style={{ color: 'var(--text-tertiary)' }}>
                    Sent to the AI when a guest taps this topic
                  </p>
                  <textarea
                    rows={3}
                    placeholder="e.g. Tell me about the swimming pool and sports facilities at this property"
                    value={editing.topic.faq_question}
                    onChange={e => setEditing(ed => ed ? { ...ed, topic: { ...ed.topic, faq_question: e.target.value } } : null)}
                    className="w-full rounded-xl px-3 py-2.5 text-sm resize-none"
                    style={{
                      backgroundColor: 'var(--input-bg)',
                      border: '0.5px solid var(--input-border)',
                      color: 'var(--input-text)',
                    }}
                  />
                </div>

                {/* Detection keywords */}
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest" style={{ color: 'var(--text-tertiary)' }}>
                    Detection Keywords
                  </label>
                  <p className="text-[10px] mt-0.5 mb-1.5" style={{ color: 'var(--text-tertiary)' }}>
                    Keywords or regex patterns that auto-trigger this topic from free text
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="e.g. pool, swim"
                      value={regexInput}
                      onChange={e => setRegexInput(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addRegex(); } }}
                      className="flex-1 rounded-xl px-3 py-2 text-sm"
                      style={{
                        backgroundColor: 'var(--input-bg)',
                        border: '0.5px solid var(--input-border)',
                        color: 'var(--input-text)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={addRegex}
                      className="px-3 py-2 rounded-xl text-[11px] font-bold"
                      style={{ backgroundColor: 'rgba(192,154,107,0.15)', color: 'var(--amber-oak)' }}
                    >
                      Add
                    </button>
                  </div>
                  {editing.topic.regex_patterns.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2.5">
                      {editing.topic.regex_patterns.map((p, i) => (
                        <span
                          key={i}
                          className="flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded-md"
                          style={{
                            backgroundColor: 'rgba(192,154,107,0.12)',
                            color: 'var(--amber-oak)',
                            border: '0.5px solid rgba(192,154,107,0.25)',
                          }}
                        >
                          {p}
                          <button onClick={() => removeRegex(i)} className="opacity-60 hover:opacity-100 ml-0.5">
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Follow-up topics */}
                {topics.filter(t => !editing.id || t.id !== editing.id).length > 0 && (
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest" style={{ color: 'var(--text-tertiary)' }}>
                      Follow-up Topics <span className="font-normal normal-case">· up to 3</span>
                    </label>
                    <p className="text-[10px] mt-0.5 mb-2" style={{ color: 'var(--text-tertiary)' }}>
                      Quick-reply buttons shown after the AI answers this topic
                    </p>
                    <div className="space-y-1.5">
                      {/* "All topics" special option */}
                      {(() => {
                        const isChecked = editing.topic.related_topic_keys.includes('default');
                        const canAdd = !isChecked && editing.topic.related_topic_keys.length < 3;
                        return (
                          <label
                            className="flex items-center gap-3 rounded-xl px-3 py-2.5 cursor-pointer"
                            style={{
                              backgroundColor: 'var(--input-bg)',
                              border: `0.5px solid ${isChecked ? 'rgba(192,154,107,0.35)' : 'var(--input-border)'}`,
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={!canAdd && !isChecked}
                              onChange={e => {
                                setEditing(ed => {
                                  if (!ed) return null;
                                  const keys = e.target.checked
                                    ? [...ed.topic.related_topic_keys, 'default'].slice(0, 3)
                                    : ed.topic.related_topic_keys.filter(k => k !== 'default');
                                  return { ...ed, topic: { ...ed.topic, related_topic_keys: keys } };
                                });
                              }}
                              className="w-4 h-4 rounded"
                              style={{ accentColor: 'var(--amber-oak)' }}
                            />
                            <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                              📋 All topics (show full menu)
                            </span>
                          </label>
                        );
                      })()}
                      {/* Other topics */}
                      {topics
                        .filter(t => !editing.id || t.id !== editing.id)
                        .map(t => {
                          const isChecked = editing.topic.related_topic_keys.includes(t.topic_key);
                          const canAdd = !isChecked && editing.topic.related_topic_keys.length < 3;
                          return (
                            <label
                              key={t.id}
                              className="flex items-center gap-3 rounded-xl px-3 py-2.5 cursor-pointer"
                              style={{
                                backgroundColor: 'var(--input-bg)',
                                border: `0.5px solid ${isChecked ? 'rgba(192,154,107,0.35)' : 'var(--input-border)'}`,
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={!canAdd && !isChecked}
                                onChange={e => {
                                  setEditing(ed => {
                                    if (!ed) return null;
                                    const keys = e.target.checked
                                      ? [...ed.topic.related_topic_keys, t.topic_key].slice(0, 3)
                                      : ed.topic.related_topic_keys.filter(k => k !== t.topic_key);
                                    return { ...ed, topic: { ...ed.topic, related_topic_keys: keys } };
                                  });
                                }}
                                className="w-4 h-4 rounded"
                                style={{ accentColor: 'var(--amber-oak)' }}
                              />
                              <span className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                                {t.list_title}
                              </span>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                )}

                <div className="h-2" />
              </div>

              {/* Sheet footer */}
              <div
                className="shrink-0 px-5 py-4"
                style={{ borderTop: '0.5px solid var(--border)' }}
              >
                <button
                  type="button"
                  onClick={saveTopic}
                  disabled={
                    saving ||
                    !editing.topic.list_title.trim() ||
                    editing.topic.list_title.length > 24 ||
                    !editing.topic.topic_key.trim() ||
                    !editing.topic.faq_question.trim()
                  }
                  className="w-full py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-opacity disabled:opacity-40"
                  style={{ backgroundColor: 'var(--amber-oak)', color: '#fff' }}
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  {saving ? 'Saving…' : editing.id ? 'Save changes' : 'Add topic'}
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
