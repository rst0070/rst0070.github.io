---
title: "What is a \"good\" transcript? Measuring meeting STT by asking questions"
date: 2026-12-21
lastmod: 2026-12-21
---

In this post, I share how I approached a quality issue in meeting transcription: speech-to-text (STT), then live translation.
I had a guess about the cause, but no way to tell whether a transcript was actually good.
So I built a way to measure it first, then tested the guess.

The flow is:

1. **Motivation**: why I thought the STT was guessing wrong
2. **What is "good"?**: how I defined a good transcript
3. **The benchmark**: how it measures that, and why I trust it
4. **Testing the guess**: noisy audio, plus context for STT and translation
5. **Results**: context helped STT terms; translation had nothing to fix
6. **Takeaways**

## 1. Motivation

At work I use a meeting-record feature that transcribes a meeting live and translates each segment.
Most of my meetings are in Traditional Chinese, and the transcripts often felt wrong.

My guess was about **how STT guesses**.

- When the sound is clear, only one word fits it.
- When the sound is unclear (noise, fast speech, a bad mic), several words fit, and the STT picks the one that is **most likely in general**.

In everyday talk, that's usually right.
In a specialized meeting, like a bio lab's or a software team's, it often isn't.
The right word there is rare in general, but very likely *in that room*.

So my idea was to **give the STT the meeting's context**: names, products, jargon.
Context doesn't make the sound any clearer.
It changes the probabilities the STT guesses from.

I had a similar worry about translation.
Each short segment is translated alone, so maybe it loses meaning that the previous segments would have given.

Before trying either fix, I needed a way to measure whether a transcript got better.

## 2. What is "good"?

### 2.1 "Word error rate?"

The standard metric counts wrong words or characters.
But people don't read a meeting record character by character. 
They read it to know what was decided.  
  
One wrong character in a product name matters more than ten in filler words, and the metric treats them the same.

### 2.2 "Good means the reader understands"

I talked this through with an AI agent and ended up with this definition:

> **A transcript is good if a reader understands the meeting from it as well as from the original.**

Asking people to read every transcript isn't practical, but **an LLM can play the reader**.
Ask the same questions from the original and from the transcript, and count how many answers survive.

### 2.3 "Does this already exist?"

It does.
Question answering is already used to evaluate machine translation:
[Just Ask! (2021)](https://aclanthology.org/2021.wmt-1.58/),
[TREQA (2025)](https://arxiv.org/abs/2504.07583),
[AskQE (2025)](https://arxiv.org/abs/2504.11582).
  
So I didn't need a new metric. 
I needed to apply this one to STT and live translation.

## 3. The benchmark

```mermaid
flowchart LR
    S[Original script] --> Q[Questions]
    S --> A1[LLM answers from the original]
    AU[Audio + noise] --> SYS[STT or translation]
    SYS --> A2[LLM answers from the system's text]
    Q --> A1
    Q --> A2
    A1 --> G[Grader: same fact?]
    A2 --> G
    G --> R[Retention]
```

> **Retention** = of the questions answered correctly from the original, the share also answered correctly from the system's text.

A few rules keep the number honest:

- **Same model, same prompt, same questions on both sides.** Only the text changes, so any drop comes from the text.
- **The answerer uses only the text.** If the answer isn't there, it replies `NOT_IN_TEXT` instead of guessing.
- **The grader never sees the text.** It only checks whether two answers state the same fact, so it can't "repair" a broken transcript.

### 3.1 Data

Three short TED talks, because each has a human English script plus human Korean and Chinese subtitles.

| Talk | Why |
|---|---|
| Porco, "Could a Saturn moon harbor life?" | Science terms (Cassini, Enceladus) |
| Merchant, "Got a meeting? Take a walk" | Numbers, conversational argument |
| Horowitz, "Philosophy in prison" | Names, quotes, pronouns |

77 questions in total, each tagged by type (`term`, `number`, `claim`, ...).
The `term` questions are the ones my guess is about.

### 3.2 Can the benchmark fail?

A benchmark that always says 100% measures nothing, so I checked that it reacts to damage first.

| Check | Result | Rules out |
|---|---|---|
| Answer from an **empty** text | 0 / 77 correct | The LLM answering from memory |
| Remove every 5th sentence | 79% retention | A score that doesn't drop when information is lost |
| Answer from human ko / zh subtitles | ≥ 95% agree with English | A translated reference that can't answer the questions |

## 4. Testing the guess

### 4.1 "Clean audio is already perfect?"

On clean audio, STT kept **77 / 77** questions.
There was nothing for context to fix.

But my guess was about **unclear** sound.
So I mixed pink noise into the audio and lowered the signal-to-noise ratio:

| Noise level (SNR) | 10 dB | 5 dB | 0 dB | **−3 dB** | −6 dB |
|---|---|---|---|---|---|
| Retention | 100% | 100% | 83–91% | **74%** | 48% |

At −3 dB, most lost questions were **terms**, exactly where STT falls back to general guesses.
At −6 dB whole passages disappear.
So I tested at −3 dB.

The same audio gave different results on different runs, so every condition ran **3 times**.

### 4.2 The fixes

| Fix | Compared |
|---|---|
| STT context (Azure) | no context vs. a list of 45 terms |
| STT context (OpenAI) | no context vs. a term list vs. a description + term list |
| Translation context (Korean, Chinese) | each segment alone vs. with the previous 3 segments |

For translation, I translated the **human** script cut at the STT's segment breaks.
That way STT errors don't leak into the translation score.

## 5. Results

![Final result](/assets/notes/26/12-21/final-result.png)

### 5.1 STT context: the guess held, for terms

- Term questions kept went up on both providers: **Azure 39% → 61%, OpenAI 36% → 72%.**
  Without context, "Cassini" and "Enceladus" became ordinary words. With context, they came out right.
- Overall retention went up only on OpenAI (**49% → 58%**).
  On Azure it stayed flat: terms are only about 1 in 6 questions, and most of what noise destroys is numbers and claims, which a term list can't fix.
- A plain **term list** gave most of the gain. Adding a description changed little.
- No extra latency.

The individual questions showed where the limits are:

- **Context can't bring back a word the noise fully covers.**
  "San Quentin" was heard as "San Francisco" in almost every run: the general guess, exactly as I expected. But with no sound left to work with, context had nothing to tip.
- **Context can push too hard.**
  "Cassini" was said 3 times but written 5–7 times.
  In one talk, "moment" became "with Kant", a name from the context, and a question that was always answered correctly started failing.

### 5.2 Translation context: nothing to fix

Without context, translation already kept **99.5%** (Korean) and **100%** (Chinese).
Short segments didn't lose the facts, so context had nothing to recover.

It also cost something: with the previous segments in the prompt, **13%** of Korean segments repeated earlier text.

## 6. Takeaways

- My guess was half right.
  - **STT:** when sound is unclear, STT picks the generally likely word, and context fixes that for terms.
  - **Translation:** short segments don't lose meaning, so there's nothing to fix.
- Define "good" before fixing anything.
  - "Can a reader still answer the questions?" turned a vague feeling into a number, and showed me which half of the guess was worth building.
- Keep context short: names and jargon.
  - Most of the gain comes from a term list, and more context means more words that were never said.

Limits: these are English TED talks with synthetic noise, not my Chinese meetings, and only 77 questions.
The next step is the same test on real meeting recordings.
