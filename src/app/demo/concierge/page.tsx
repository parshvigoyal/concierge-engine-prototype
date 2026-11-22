"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { RotateCcw, ExternalLink } from "lucide-react";
import PhoneFrame from "../_components/PhoneFrame";
import DemoSwitch from "../_components/DemoSwitch";
import { useLang } from "../_components/LangContext";
import { CONC } from "../_i18n";

type TopicKey = "food" | "directions" | "checkin" | "transport";

interface Bubble {
    id: string;
    from: "guest" | "qord";
    text: string;
    mapsUrl?: string;
    mapsLabel?: string;
}

const spring = { type: "spring" as const, stiffness: 280, damping: 28 };

function renderText(text: string) {
    return text.split("\n").map((line, i, arr) => {
        const parts = line.split(/(\*[^*]+\*)/g);
        return (
            <span key={i}>
                {parts.map((p, j) =>
                    p.startsWith("*") && p.endsWith("*")
                        ? <strong key={j}>{p.slice(1, -1)}</strong>
                        : p
                )}
                {i < arr.length - 1 && <br />}
            </span>
        );
    });
}

function MapsCard({ url, label }: { url: string; label: string }) {
    return (
        <a href={url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>
            <div style={{ marginTop: 8, border: "1px solid rgba(66,133,244,0.3)", borderRadius: 10, overflow: "hidden", backgroundColor: "rgba(66,133,244,0.06)", cursor: "pointer" }}>
                <div style={{ background: "linear-gradient(135deg,#4285F4 0%,#34A853 100%)", height: 48, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>📍</div>
                <div style={{ padding: "7px 10px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <div>
                        <div style={{ fontSize: 11, fontWeight: 700, color: "#4285F4" }}>Google Maps</div>
                        <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 1 }}>{label}</div>
                    </div>
                    <ExternalLink size={12} color="#4285F4" />
                </div>
            </div>
        </a>
    );
}

export default function ConciergeDemo() {
    const { lang } = useLang();
    const t = CONC[lang];

    const [bubbles, setBubbles] = useState<Bubble[]>([{ id: "init", from: "qord", text: t.initMsg }]);
    const [askedTopics, setAskedTopics] = useState<Set<TopicKey>>(new Set());
    const [typing, setTyping] = useState(false);

    // reset when lang changes — derive initial bubble from current t
    const initBubble = { id: "init", from: "qord" as const, text: t.initMsg };

    const lastAsked = [...askedTopics].at(-1) as TopicKey | undefined;
    const activeTopic = lastAsked ? t.topics.find(tp => tp.key === lastAsked) : undefined;
    const eyebrow = activeTopic ? activeTopic.eyebrow : t.initEyebrow;
    const caption  = activeTopic ? activeTopic.caption  : t.initCaption;

    function askTopic(key: TopicKey) {
        if (askedTopics.has(key) || typing) return;
        const topic = t.topics.find(tp => tp.key === key)!;
        setBubbles(b => [...b, { id: `${key}-guest`, from: "guest", text: topic.guestMsg }]);
        setAskedTopics(s => new Set([...s, key]));
        setTyping(true);
        setTimeout(() => {
            setBubbles(b => [...b, { id: `${key}-reply`, from: "qord", text: topic.reply, mapsUrl: topic.mapsUrl, mapsLabel: topic.mapsLabel }]);
            setTyping(false);
        }, 1400);
    }

    function reset() {
        setBubbles([{ id: "init", from: "qord", text: t.initMsg }]);
        setAskedTopics(new Set());
        setTyping(false);
    }

    // Reset when language changes
    const [prevLang, setPrevLang] = useState(lang);
    if (lang !== prevLang) {
        setPrevLang(lang);
        setBubbles([initBubble]);
        setAskedTopics(new Set());
        setTyping(false);
    }

    const remaining = t.topics.filter(tp => !askedTopics.has(tp.key));

    return (
        <PhoneFrame eyebrow={eyebrow} caption={caption}>
            <div className="relative w-full h-full min-h-0 flex flex-col" style={{ backgroundColor: "#ECE5DD" }}>
                <DemoSwitch />

                {/* WhatsApp header */}
                <div className="flex-shrink-0 flex items-center gap-2.5 px-4 py-2.5" style={{ backgroundColor: "#075E54" }}>
                    <div style={{ width: 36, height: 36, borderRadius: "50%", backgroundColor: "rgba(255,255,255,0.15)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17 }}>🤖</div>
                    <div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: "#fff" }}>Kanha Retreat</div>
                        <div style={{ fontSize: 11, color: "rgba(255,255,255,0.7)" }}>AI Concierge</div>
                    </div>
                </div>

                {/* Chat */}
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <AnimatePresence initial={false}>
                        {bubbles.map((b) => (
                            <motion.div key={b.id}
                                initial={{ opacity: 0, y: 10, scale: 0.96 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                transition={spring}
                                style={{ alignSelf: b.from === "guest" ? "flex-end" : "flex-start", maxWidth: "80%" }}>
                                <div style={{ padding: "8px 11px", borderRadius: b.from === "guest" ? "14px 4px 14px 14px" : "4px 14px 14px 14px", backgroundColor: b.from === "guest" ? "#DCF8C6" : "#fff", fontSize: 13, lineHeight: 1.5, color: "#1a1a1a", boxShadow: "0 1px 2px rgba(0,0,0,0.1)" }}>
                                    {renderText(b.text)}
                                    {b.mapsUrl && b.mapsLabel && <MapsCard url={b.mapsUrl} label={b.mapsLabel} />}
                                </div>
                                <div style={{ fontSize: 10, color: "#888", textAlign: b.from === "guest" ? "right" : "left", marginTop: 2, paddingInline: 4 }}>
                                    {b.from === "guest" ? "now · ✓✓" : "now"}
                                </div>
                            </motion.div>
                        ))}
                        {typing && (
                            <motion.div key="typing" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} style={{ alignSelf: "flex-start" }}>
                                <div style={{ padding: "10px 14px", borderRadius: "4px 14px 14px 14px", backgroundColor: "#fff", boxShadow: "0 1px 2px rgba(0,0,0,0.1)", display: "flex", gap: 4 }}>
                                    {[0, 1, 2].map(i => <div key={i} style={{ width: 7, height: 7, borderRadius: "50%", backgroundColor: "#aaa", animation: `bounce 1.2s ease-in-out ${i * 0.2}s infinite` }} />)}
                                </div>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>

                {/* Quick replies */}
                <div className="flex-shrink-0 px-3 pt-2" style={{ paddingBottom: "max(0.75rem,env(safe-area-inset-bottom,0px))", backgroundColor: "rgba(236,229,221,0.9)" }}>
                    {remaining.length > 0 && !typing && (
                        <div style={{ marginBottom: 8 }}>
                            <div style={{ fontSize: 10, fontWeight: 700, color: "#666", marginBottom: 6, textTransform: "uppercase", letterSpacing: "0.05em" }}>{t.tapPrompt}</div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                                {remaining.map(tp => (
                                    <motion.button key={tp.key} whileTap={{ scale: 0.93 }} onClick={() => askTopic(tp.key)}
                                        style={{ padding: "7px 13px", borderRadius: 999, border: "1.5px solid var(--amber-oak)", backgroundColor: "#fff", color: "var(--amber-oak)", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", gap: 5 }}>
                                        <span>{tp.icon}</span><span>{tp.label}</span>
                                    </motion.button>
                                ))}
                            </div>
                        </div>
                    )}
                    {remaining.length === 0 && !typing && (
                        <motion.button initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={reset}
                            style={{ width: "100%", padding: "10px", borderRadius: 12, border: "1px solid var(--border)", backgroundColor: "var(--surface)", color: "var(--text-secondary)", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, marginBottom: 4 }}>
                            <RotateCcw size={13} /> {t.restart}
                        </motion.button>
                    )}
                </div>
            </div>
            <style>{`@keyframes bounce{0%,80%,100%{transform:translateY(0)}40%{transform:translateY(-5px)}}`}</style>
        </PhoneFrame>
    );
}
