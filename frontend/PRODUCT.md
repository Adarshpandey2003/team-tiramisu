# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Call takers (Dispatch):** take the emergency call. An LLM reads the transcript, fills the stroke fields and suggests the next question to ask.
- **Paramedics (Ambulance crew):** use a tablet in the vehicle, often in gloves and under time pressure. They drive to the patient, score RACE on scene, take vitals, send the pre-alert and transport.
- **Hospital stroke teams:** receive a sealed pre-alert that only they can open, and prepare for the patient.
- **Region view:** for the hackathon judges. It shows where each routing strategy wins.

## Product Purpose

Time is Brain simulates the prehospital stroke chain for Saxony-Anhalt and adds the missing piece: a routing decision aid. For any incident location and stroke severity, it shows which routing reaches the right treatment fastest: the nearest stroke unit, or a distant thrombectomy centre. Every answer comes with a plain-language "why". Success means showing minutes saved in at least one realistic scenario, live.

## Positioning

The routing decision is deterministic code, and it is always explained. The LLM only extracts fields, phrases questions and explains; it never decides. Pre-alerts are sealed so that only the receiving hospital can read them, and every case can be erased (GDPR).

## Operating Context

- Built for the MedTech & More Hackathon (Universitätsmedizin Magdeburg, 3–5 Dec 2026).
- One web app with four role screens: Dispatch, Ambulance (tablet, landscape), Hospital and Region. Updates arrive live over WebSocket.
- The LLM is plug-and-play: local Ollama (medgemma2:e4b) by default, any OpenAI-compatible server (vLLM) or a fine-tuned model later.

## Capabilities and Constraints

- RACE scoring, the missing-field checklist and the routing decision are deterministic, and each recommendation carries its explanation.
- The crew assistant on the ambulance screen knows the open case and the stroke protocol, and answers the crew's questions about both. It explains decisions; it never makes them. It opens as a side panel from a chat button over the map and the case. (Confirmed with the user, 2026-12-04.)
- The crew can talk to the assistant (browser speech recognition) or type. Audio is not recorded or stored.
- Only synthetic data is used. Transcripts, chat messages, request bodies and keys are never logged. The LLM runs locally (Ollama), so no transcript leaves the machine.
- Hospital secret keys stay in the browser tab; the server never reads them.
- The frontend is built first, against a mock backend. The FastAPI backend implements docs/api-contract.md.
- The interface copy is in English.

## Brand Commitments

The product is called Time is Brain.

## Evidence on Hand

- The hospital list and time constants come from public sources and configurable defaults. The organisers' data may replace them.
- Synthetic call scripts are in frontend/src/stt/scripts.
- No real patients, outcomes, testimonials or benchmarks exist. Do not invent them.

## Product Principles

1. Decisions are deterministic and explained in plain words; the LLM never decides.
2. Every minute counts, so the next action is always one tap away.
3. Privacy by design: the least data needed, sealed to one hospital, and erasable.
4. Built for the scene: gloved hands, a moving vehicle, reading at a glance.

## Accessibility & Inclusion

- Touch targets are large enough for gloved hands.
- State is never carried by colour alone.
- Every control works with a keyboard and a screen reader.
