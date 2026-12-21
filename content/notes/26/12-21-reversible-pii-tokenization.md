---
title: "Reversible PII tokenization - the LLM sees an alias, the tool gets the real value"
date: 2026-12-21
lastmod: 2026-12-21
---

This is a design record of a feature built on the middleware system from *[Design of AI Agent Middelware](./26-05-29-middleware-of-ai-agent)*.  
It also uses the RPC from *[RPC from sandbox to application](./26-06-08-rpc-from-sandbox-to-application)*.

## 1. Motivation

A common hook masks PII in the user's message before the LLM sees it.  
The masking itself works well. But it causes a problem with tools.  
  
For example, a user asks: *"How much money is in my account 12345678901234?"*

1. The masking hook changes the account number to `1234XXXXXX1234`.
2. Only the masked message goes forward. The original value is lost.
3. The agent calls the balance tool with `1234XXXXXX1234`.
4. The tool can't find that account, so it returns **all accounts** of the user.

Masking is one-way.  
The LLM can't see the account number. This is what we want.  
But the tool can't see it either. This is what we don't want.  
  
So there were only two options, and both are bad:

- Don't mask: the PII goes to the LLM.
- Mask: every tool that searches by that value stops working.

This is not a problem of one customer.  
It happens whenever a user types a sensitive value and a tool needs that value as a search key.  
For example: account numbers, policy numbers, medical record numbers, national IDs.  
  
The goal: **the LLM sees a substitute, and an authorized tool gets the real value.**

## 2. The original request, and why I didn't build it

The original request was this:

- Replace the value with a **fake value of the same length and character set**.
- Keep a mapping table (fake → real).
- Right before an authorized tool is called, put the real value back.

The "same shape" part was for existing tools. Their parameter validation would still pass.  
For example, `12345678901234` becomes another random 14-digit number.  
  
This works for account numbers. So I tried to make it work for every kind of value.

### 2.1 Making a fake value for an unknown format

For letters and numbers, it looks easy.  
I can replace each character with a random one of the same kind:

```python
def fake_like(real: str, rng) -> str:
    out = []
    for ch in real:
        if ch.isdigit():   out.append(rng.choice(digits))
        elif ch.isupper(): out.append(rng.choice(ascii_uppercase))
        elif ch.islower(): out.append(rng.choice(ascii_lowercase))
        else:              out.append(ch)   # keep separators
    return ''.join(out)
```

`A123-4567-89` → `Q874-2019-53`.  
But our PII detection supports provider-specific types that we never modelled ourselves.  
(The design is in *[Design note: making a contract between business logic and heterogeneous adapters](./26-07-22-contract-heterogeneous-adapters)*.)  
So the real question is: what is the right fake value for a type I don't know?  
I found three problems.

**1. I don't know the right way to make a fake value.**  
Replacing letters and numbers may work for some types. But I can't be sure it is right for every type.  
A national ID has a check digit. A SWIFT code must be a registered code. A date has a valid range.  
Each type has its own rules, and I don't know the rules of an unknown type.

**2. For an unknown character set, the only option can leak information.**  
Take a Chinese name like `金元彬`.  
I can't assume which characters are possible, so I can't pick random ones.  
The only thing I can do is reuse the given characters, for example by changing their order: `彬金元`.  
That is not a real fake value. It still contains the original characters, so it leaks part of the information.

**3. A fake value can confuse the LLM.**  
Recent high-performing models think beyond what is given.  
For example, a model may notice that a fake national ID has a wrong check digit.  
Then it may try to fix the number, tell the user the ID is invalid, or refuse to call the tool.  
Once this happens, I can't be sure the feature works as expected.

### 2.2 Format-preserving encryption doesn't solve it

FF1 / FF3-1 (NIST SP 800-38G) is the standard way to "encrypt a value and keep its shape".  
But it needs a fixed alphabet for each type of value.  
That is exactly what I don't know for an unknown type.  
  
Also, we already keep a mapping table. Restoring is just a lookup.  
So encryption doesn't add anything here.

### 2.3 Three requirements

From these problems, I got three requirements:

1. The substitute must be created **without knowing the value's format**.
2. The substitute must **not contain the original**, not even part of it.
3. The LLM must **see that it is a placeholder**, so it doesn't reason about it as a real value.

A same-shape fake value can't meet any of them.  
So I gave up on keeping the format.

## 3. An alias, and a two-faced tool wrapper

### 3.1 The alias

The substitute is a visible marker: `{{label-N}}`. For example `{{account-1}}`, `{{身分證-1}}`.

- **No format needed.** The hook chooses the label, and the platform adds a number.
- **Nothing from the original.** It is only a label and a number.
- **Clearly a placeholder.** The LLM doesn't try to check or fix it like a real ID.
- **Easy for the model to copy.** It is short: one word and a small number. A UUID is also unique, but much harder for a model to copy exactly.
- **Same value, same alias.** Inside one conversation, the same value always gets the same alias. So the model can refer to `{{account-1}}` again in later turns.

The text with aliases is what we save to the database and send to the LLM.  
The original value is never saved in the message.

### 3.2 Minting is a capability, and only minting

The hook has to create the alias, because the hook is what sees the original value.  
My first idea: the hook returns two things, the modified text and the mapping `{alias: original}`.  
This didn't work, for two reasons.

- **The mapping would be logged.** Whatever a hook returns goes into the hook execution log, and admins can export that log. So the original values would end up in a plain, exportable table.
- **The sandbox can't keep the counter.** `{{account-1}}` must still mean the same account in turn 3, and the next account must be `account-2`. But the sandbox has no state and no network. It doesn't know what earlier turns created. So this is not only a security problem. It just can't work correctly.

The sandbox already has a way to ask the application for things: **capabilities**.  
So creating an alias became a capability, `alias.mint`:

```python
def execute(context, settings):
    text = context["outgoing"]
    for finding in context["host_call"]("pii.detect", {"text": text})["findings"]:
        alias = context["host_call"]("alias.mint", {"original": finding["value"], "label": "account"})["alias"]
        text = text.replace(finding["value"], alias)
    return {"action": "modify", "outgoing": text}
```

With this:

- The hook still returns only text. The protocol between the hook and the engine doesn't change.
- The mapping is never in the hook's return value.
- The application keeps the counter.

The capability works **in one direction only**.  
A hook can create an alias, but it can never get the original back from an alias.  
Usually, "create" and "restore" go together in one service.  
I split them: the sandbox can only create, and only the tool executor can restore.  
Because of this, untrusted hook code can use the feature without ever seeing the stored values.  
  
If creating an alias fails, the whole message is blocked.  
The hook can't ignore the error and send the original value forward.

### 3.3 The two-faced wrapper

Now the model has `{{account-1}}` and wants to call `get_balance(account=...)`.  
Each tool that the organization trusts is wrapped. The wrapper has two faces.

**Face 1: what the LLM sees (a wider schema)**  
The tool's schema says `account: string, 14 digits`. But the model's context has `{{account-1}}`.  
These two don't match. Also, many providers force tool arguments to follow the schema, so the model may not be able to write the alias at all.  
When this happens, the model will likely **make up a 14-digit number** that fits the schema.  
That number looks like a real account number. Nothing can detect it, and it may belong to someone else.  
  
So the wrapper changes every parameter to accept *"the original type, or a `{{label-N}}` placeholder"*.  
It also adds a note to the parameter: pass the placeholder exactly as written, and never guess the value.  
The system prompt also lists the placeholders in the conversation.  
Now the schema and the context say the same thing.

**Face 2: what the executor sees (restore, or refuse)**  
Right before the real tool runs, every alias in the arguments is looked up in the vault.

- Every alias is found → the tool is called with the original values.
- Any alias is not found (expired, from another conversation, typo) → **the tool is not called.** The user is asked to type the value again.

There is no third case.  
A trusted tool never gets an alias, and never gets a value that didn't come from the vault.  
  
After the tool runs, any original value in its output or error message is changed back to the alias.  
This happens before the output goes to the model or to the logs.  
  
A tool that is not trusted has no wrapper. It gets `{{account-1}}` as-is.

## 4. Architecture

```mermaid
sequenceDiagram
    participant U as User
    participant H as Hook (sandbox)
    participant V as Alias vault (application)
    participant L as LLM
    participant W as Tool wrapper
    participant T as Tool

    U->>H: "balance of 12345678901234?"
    H->>V: alias.mint(original, label="account")
    Note over V: seen in this conversation? same alias<br/>else next number, store encrypted value with TTL
    V-->>H: {{account-1}}
    H-->>L: "balance of {{account-1}}?" (saved + sent)
    L->>W: get_balance(account="{{account-1}}")<br/>(schema accepts placeholders)
    alt tool trusted, and every alias is found
        W->>V: restore (application only)
        V-->>W: 12345678901234
        W->>T: get_balance(account="12345678901234")
        T-->>W: result
        W-->>L: result, original values changed back to aliases
    else any alias not found
        W-->>L: refused, tool not called
    else tool not trusted
        W->>T: get_balance(account="{{account-1}}")
        T-->>W: validation error
    end
```

**The vault**

- It is Redis, separated per conversation.
- One Lua script does three steps at once: check if the value already has an alias, increase the number, and save. If these were separate steps, two turns running at the same time could create two aliases for one value.
- The original value is saved encrypted (AES-GCM).
- To find "does this value already have an alias", the key is a **keyed HMAC** of the value, not a plain hash. A plain SHA-256 of a 14-digit number is easy to brute-force, so anyone who can read Redis could find the original.
- Each mapping has a TTL (one day by default). The TTL restarts every time the value is mentioned again. Expired keys are deleted by Redis.
- If Redis runs out of memory, it may delete a mapping early. Then the tool call is refused, but nothing leaks. When the user types the value again, a new alias is created, so the conversation can continue.
- Only the vault reads and writes these keys. If we replace Redis later, only the vault changes.

**Trust**

- It is set per organization, per tool or connector. MCP tools are included.
- **Nothing is trusted by default.** A newly added tool is not trusted.
- Trust is attached to the tool object when the agent's tool list is built. It is not matched by tool name, because MCP tool names can be shortened or collide.
- If some agent mode builds its own tool list without the wrapper, nothing leaks. Its aliases can't be restored, so its tool calls are refused.

## 5. Findings

### 5.1 Checking that models copy the alias correctly

The lookup only works if the model copies the alias exactly.  
If the model writes `{{account 1}}` or misses a brace, the tool call is refused.  
That is safe, but if it happens often, the feature is not useful.  
And the worst case is a model that makes up a value instead of copying the alias, because we can't detect that.  
  
So before building the feature, I tested it.  
For each provider, I ran about 200 tool calls where the correct argument was an alias.  
The wider schema and the placeholder list were in place.  
The target was: at least 99% copied exactly, and no made-up values at all.

| Model | Tool calls / alias arguments | Copied exactly | Made-up values |
|---|---|---|---|
| Claude Sonnet 4.5 | 200 / 267 | 100% | 0 |
| GPT-4.1 | 200 / 267 | 100% | 0 |
| Gemini 2.5 Flash | separate run | passed | 0 |

The test cases included Unicode labels (`{{身分證-1}}`), labels with hyphens, and nested parameters.  
All three providers also accepted the wider schema.

### 5.2 What I accepted

- **The user sees the alias.** The reply says "your account `{{account-1}}` has a balance of …", because replies are not changed back. With a same-shape fake value, the user would see a real-looking but wrong number. The placeholder is clearer than that.
- **An untrusted tool fails instead of returning wrong data.** A tool that expects 14 digits rejects `{{account-1}}`. With masking, the same tool returned all accounts, which was the original bug. An error is better than a wrong answer that looks correct.

### 5.3 Takeaways

- **Don't make a fake value for a format you don't know.** You can't be sure it is correct, it may leak part of the original, and the LLM may treat it as a real value.
- **Don't give the LLM two specs that disagree.** The model will likely make up a value to satisfy one of them, and you can't see it happen. It is better to remove the disagreement than to hope the model chooses correctly.
- **Don't decide by how a value looks.** The executor never checks if a value looks like an account number. It only checks if the value came from the vault.
- **"Who owns this state?" can find real bugs.** It looked like a design-style question. But it showed that the sandbox design couldn't work, and the answer gave me the create-only capability.
