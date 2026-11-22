"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Pause, Play, ExternalLink } from "lucide-react";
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

// ── Shared helpers ────────────────────────────────────────────────────────────

function wait(ms: number) {
    return new Promise<void>(resolve => setTimeout(resolve, ms));
}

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

// ── Paper plane cursor ────────────────────────────────────────────────────────

function PaperPlane({ x, y, clicking }: { x: number; y: number; clicking: boolean }) {
    return (
        <motion.div
            animate={{
                left: `${x}%`,
                top:  `${y}%`,
                scale: clicking ? 0.78 : 1,
            }}
            transition={{
                left:  { type: "spring", stiffness: 68, damping: 17 },
                top:   { type: "spring", stiffness: 68, damping: 17 },
                scale: { type: "spring", stiffness: 520, damping: 24 },
            }}
            style={{
                position: "absolute",
                marginLeft: -25,
                marginTop: 12,
                pointerEvents: "none",
                zIndex: 50,
                filter: "drop-shadow(0 3px 10px rgba(0,0,0,0.42)) drop-shadow(0 1px 2px rgba(0,0,0,0.28))",
            }}
        >
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
                <path d="M 3 25 L 25 3 L 18 26 L 13 17 Z"
                      fill="#C09A6B" stroke="white" strokeWidth="1.6" strokeLinejoin="round"/>
                <path d="M 13 17 L 18 26" stroke="rgba(255,255,255,0.6)" strokeWidth="1.2" strokeLinecap="round"/>
            </svg>
        </motion.div>
    );
}

// ── Tap ripple ────────────────────────────────────────────────────────────────

function TapRipple({ x, y, rippleKey }: { x: number; y: number; rippleKey: number }) {
    if (rippleKey < 0) return null;
    return (
        <AnimatePresence mode="wait">
            <motion.div
                key={rippleKey}
                initial={{ scale: 0.2, opacity: 0.85 }}
                animate={{ scale: 2.8, opacity: 0 }}
                exit={{}}
                transition={{ duration: 0.55, ease: "easeOut" }}
                style={{
                    position: "absolute",
                    left: `${x}%`, top: `${y}%`,
                    width: 20, height: 20,
                    borderRadius: "50%",
                    border: "1.8px solid rgba(192,154,107,0.75)",
                    backgroundColor: "rgba(192,154,107,0.18)",
                    marginLeft: -10, marginTop: -10,
                    pointerEvents: "none",
                    zIndex: 49,
                }}
            />
        </AnimatePresence>
    );
}

// ── Maps card ─────────────────────────────────────────────────────────────────

function MapsCard({ url, label }: { url: string; label: string }) {
    return (
        <div style={{ marginTop: 8, border: "1px solid rgba(66,133,244,0.3)", borderRadius: 10, overflow: "hidden", backgroundColor: "rgba(66,133,244,0.06)" }}>
            <div style={{ background: "linear-gradient(135deg,#4285F4 0%,#34A853 100%)", height: 48, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>📍</div>
            <div style={{ padding: "7px 10px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: "#4285F4" }}>Google Maps</div>
                    <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 1 }}>{label}</div>
                </div>
                <ExternalLink size={12} color="#4285F4" />
            </div>
        </div>
    );
}

// ── Typing indicator ──────────────────────────────────────────────────────────

function TypingBubble() {
    return (
        <motion.div
            key="typing"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            style={{ alignSelf: "flex-start" }}
        >
            <div style={{ padding: "10px 14px", borderRadius: "4px 14px 14px 14px", backgroundColor: "#fff", boxShadow: "0 1px 2px rgba(0,0,0,0.1)", display: "flex", gap: 4 }}>
                {[0, 1, 2].map(i => (
                    <div key={i} style={{ width: 7, height: 7, borderRadius: "50%", backgroundColor: "#aaa", animation: `bounce 1.2s ease-in-out ${i * 0.2}s infinite` }} />
                ))}
            </div>
        </motion.div>
    );
}

// ── Quick-reply button ────────────────────────────────────────────────────────

function QuickBtn({ icon, label, tapped }: { icon: string; label: string; tapped: boolean }) {
    return (
        <motion.div
            layout
            animate={{
                backgroundColor: tapped ? "#C09A6B" : "#fff",
                borderColor: tapped ? "#C09A6B" : "var(--amber-oak)",
                color: tapped ? "#fff" : "var(--amber-oak)",
            }}
            transition={{ duration: 0.25 }}
            style={{
                padding: "7px 13px", borderRadius: 999,
                border: "1.5px solid",
                fontSize: 12, fontWeight: 700,
                cursor: "default", fontFamily: "inherit",
                display: "flex", alignItems: "center", gap: 5,
            }}
        >
            <span>{icon}</span><span>{label}</span>
        </motion.div>
    );
}

// ── Timeline scenes ───────────────────────────────────────────────────────────
// All 4 quick-reply buttons stay visible throughout the animation.
// They fill amber when tapped. Cursor positions are % of the phone inner area.
//
// Layout (phone ~340px wide, buttons in flex-wrap with 7px gap, 12px h-padding):
//   Row 1: Food (~95px) | Directions (~110px)
//   Row 2: Check-in (~105px) | Transport (~90px)
//
// Button centre x-positions (from left edge of phone, as %):
//   Food:       (12 + 47.5) / 340 ≈ 17%
//   Directions: (12 + 95 + 7 + 55) / 340 ≈ 49%
//   Check-in:   (12 + 52.5) / 340 ≈ 19%
//   Transport:  (12 + 105 + 7 + 45) / 340 ≈ 50%
//
// y-positions: the quick-reply area bottom is approx 88% (row 1) and 94% (row 2)
// The exact y depends on PhoneFrame inner height — these are tuned estimates.

const SCENES: { key: TopicKey; btnX: number; btnY: number; readMs: number; replyReadMs: number }[] = [
    { key: "food",       btnX: 17, btnY: 88, readMs: 2400, replyReadMs: 2800 },
    { key: "directions", btnX: 49, btnY: 88, readMs: 1200, replyReadMs: 3200 }, // has maps card
    { key: "checkin",    btnX: 19, btnY: 94, readMs: 1200, replyReadMs: 2800 },
    { key: "transport",  btnX: 50, btnY: 94, readMs: 1000, replyReadMs: 3600 },
];

const REST = { x: 50, y: 58 }; // cursor rests near the latest chat messages

// ── Main component ────────────────────────────────────────────────────────────

export default function ConciergeAnimationPage() {
    const { lang } = useLang();
    const t = CONC[lang];

    const [bubbles, setBubbles]       = useState<Bubble[]>([]);
    const [showTyping, setShowTyping] = useState(false);
    const [tapped, setTapped]         = useState<Set<TopicKey>>(new Set());
    const [eyebrow, setEyebrow]       = useState(t.initEyebrow);
    const [caption, setCaption]       = useState(t.initCaption);
    const [cursorPos, setCursorPos]   = useState(REST);
    const [isClicking, setIsClicking] = useState(false);
    const [rippleKey, setRippleKey]   = useState(-1);
    const [isPlaying, setIsPlaying]   = useState(true);

    const cancelRef  = useRef(false);
    const chatEndRef = useRef<HTMLDivElement>(null);

    // Scroll chat to latest message
    const scrollToBottom = useCallback(() => {
        chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }, []);

    useEffect(() => {
        if (!isPlaying) { cancelRef.current = true; return; }
        cancelRef.current = false;

        async function runTimeline() {
            while (!cancelRef.current) {
                // ── Reset ─────────────────────────────────────────────────
                setBubbles([]);
                setTapped(new Set());
                setShowTyping(false);
                setEyebrow(t.initEyebrow);
                setCaption(t.initCaption);
                setCursorPos({ x: 115, y: 60 }); // fly in from right

                await wait(400);
                if (cancelRef.current) break;

                // ── Init message ──────────────────────────────────────────
                setBubbles([{ id: "init", from: "qord", text: t.initMsg }]);
                setCursorPos(REST);

                await wait(SCENES[0].readMs);
                if (cancelRef.current) break;

                // ── Each topic scene ──────────────────────────────────────
                for (const scene of SCENES) {
                    if (cancelRef.current) break;
                    const topic = t.topics.find(tp => tp.key === scene.key)!;

                    // Move cursor to button
                    setCursorPos({ x: scene.btnX, y: scene.btnY });
                    await wait(1300); // travel time
                    if (cancelRef.current) break;

                    await wait(650);  // hover
                    if (cancelRef.current) break;

                    // Tap
                    setIsClicking(true);
                    setRippleKey(k => k + 1);
                    setTapped(prev => new Set([...prev, scene.key]));
                    await wait(300);
                    setIsClicking(false);
                    if (cancelRef.current) break;

                    // Update PhoneFrame context
                    setEyebrow(topic.eyebrow);
                    setCaption(topic.caption);

                    // Float cursor to chat area while guest message appears
                    setCursorPos({ x: REST.x, y: REST.y - 8 });

                    // Guest message
                    setBubbles(prev => [...prev, { id: `${scene.key}-g`, from: "guest", text: topic.guestMsg }]);
                    scrollToBottom();
                    await wait(600);
                    if (cancelRef.current) break;

                    // Typing indicator
                    setShowTyping(true);
                    scrollToBottom();
                    await wait(1500);
                    if (cancelRef.current) break;

                    // Qord reply
                    setShowTyping(false);
                    setBubbles(prev => [...prev, {
                        id: `${scene.key}-r`, from: "qord",
                        text: topic.reply,
                        mapsUrl: topic.mapsUrl,
                        mapsLabel: topic.mapsLabel,
                    }]);
                    setCursorPos(REST);
                    scrollToBottom();

                    await wait(scene.replyReadMs);
                    if (cancelRef.current) break;
                }

                // ── End of loop: pause before restart ─────────────────────
                if (!cancelRef.current) {
                    await wait(1800);
                }
            }
        }

        runTimeline();
        return () => { cancelRef.current = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isPlaying, lang]);

    return (
        <PhoneFrame eyebrow={eyebrow} caption={caption}>
            <div style={{ position: "relative", display: "flex", flexDirection: "column", width: "100%", height: "100%", minHeight: 0, backgroundColor: "#ECE5DD", overflow: "hidden" }}>
                <DemoSwitch />

                {/* Play / Pause */}
                <button
                    onClick={() => setIsPlaying(p => !p)}
                    aria-label={isPlaying ? "Pause" : "Play"}
                    style={{ position: "absolute", top: 40, right: 6, zIndex: 60, background: "none", border: "none", cursor: "pointer", padding: 6, color: "rgba(255,255,255,0.7)", lineHeight: 0 }}
                >
                    {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                </button>

                {/* WhatsApp header */}
                <div style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 10, padding: "10px 16px", backgroundColor: "#075E54" }}>
                    <div style={{ width: 36, height: 36, borderRadius: "50%", backgroundColor: "rgba(255,255,255,0.15)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17 }}>🤖</div>
                    <div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: "#fff" }}>Kanha Retreat</div>
                        <div style={{ fontSize: 11, color: "rgba(255,255,255,0.7)" }}>AI Concierge</div>
                    </div>
                </div>

                {/* Chat area */}
                <div
                    style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", padding: "12px 12px 8px", display: "flex", flexDirection: "column", gap: 6 }}
                >
                    <AnimatePresence initial={false}>
                        {bubbles.map(b => (
                            <motion.div
                                key={b.id}
                                initial={{ opacity: 0, y: 10, scale: 0.96 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                transition={{ type: "spring", stiffness: 280, damping: 28 }}
                                style={{ alignSelf: b.from === "guest" ? "flex-end" : "flex-start", maxWidth: "80%" }}
                            >
                                <div style={{
                                    padding: "8px 11px",
                                    borderRadius: b.from === "guest" ? "14px 4px 14px 14px" : "4px 14px 14px 14px",
                                    backgroundColor: b.from === "guest" ? "#DCF8C6" : "#fff",
                                    fontSize: 13, lineHeight: 1.5, color: "#1a1a1a",
                                    boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
                                }}>
                                    {renderText(b.text)}
                                    {b.mapsUrl && b.mapsLabel && <MapsCard url={b.mapsUrl} label={b.mapsLabel} />}
                                </div>
                                <div style={{ fontSize: 10, color: "#888", textAlign: b.from === "guest" ? "right" : "left", marginTop: 2, paddingInline: 4 }}>
                                    {b.from === "guest" ? "now · ✓✓" : "now"}
                                </div>
                            </motion.div>
                        ))}
                        {showTyping && <TypingBubble />}
                    </AnimatePresence>
                    <div ref={chatEndRef} style={{ height: 1 }} />
                </div>

                {/* Quick replies — always all 4 visible; tapped ones turn amber */}
                <div style={{ flexShrink: 0, padding: "8px 12px", paddingBottom: "max(10px,env(safe-area-inset-bottom,0px))", backgroundColor: "rgba(236,229,221,0.95)" }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: "#666", marginBottom: 6, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                        {t.tapPrompt}
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                        {t.topics.map(tp => (
                            <QuickBtn
                                key={tp.key}
                                icon={tp.icon}
                                label={tp.label}
                                tapped={tapped.has(tp.key as TopicKey)}
                            />
                        ))}
                    </div>
                </div>

                {/* Cursor overlays */}
                <TapRipple x={cursorPos.x} y={cursorPos.y} rippleKey={rippleKey} />
                <PaperPlane x={cursorPos.x} y={cursorPos.y} clicking={isClicking} />
            </div>
            <style>{`@keyframes bounce{0%,80%,100%{transform:translateY(0)}40%{transform:translateY(-5px)}}`}</style>
        </PhoneFrame>
    );
}
