import { setExtensionPrompt, extension_prompt_types, extension_prompt_roles } from '../../../../script.js';
import { getSettings, getMeta, scanChat, getBlockedSmsKeys, keyOf, EXT_NAME } from './state.js';
import { eraTextspeakHint, getEra } from './era.js';
import { getSocialActivitySummary } from './social.js';
import { getBankSummaryLine, bankInjectRule } from './bank.js';
import { notesInjectBlock } from './notes.js';
import { workInjectLine } from './work.js';
import { channelInjectLine, anonInjectLine } from './channels.js';
import { plansInjectLine, plansInjectRule, getPlans } from './plans.js';
import { twitchInjectLine } from './twitch.js';
import { tinderInjectLine, inAppMatchNames } from './tinder.js';
import { pendingConsequences } from './social-events.js';

const CHAT_KEY = EXT_NAME;
const SYS_KEY = EXT_NAME + '_sys';

// Телефонный ход: последнее сообщение юзера — смс/голосовое из телефона.
// Полные правила «phone-only mode» (самый жирный блок директивы) нужны ТОЛЬКО
// в этот момент; в обычном ходе они балласт. 'now' — отвечать тегами,
// 'justEnded' — прошлый ход был смс, надо вплести переписку в сцену.
function phoneTurnState() {
    try {
        const chat = SillyTavern.getContext()?.chat || [];
        const isPhoneMsg = (m) => !!m && m.is_user
            && /<!--\s*tel:out|\[(?:СМС|SMS|Голосовое|Voice)\s*(?:→|в\s+чат|to\s+chat)/i.test(String(m.mes || ''));
        for (let i = chat.length - 1, seen = 0; i >= 0 && seen < 3; i--) {
            const m = chat[i];
            if (!m || !m.mes || m.is_system) continue;
            if (m.is_user) {
                if (!isPhoneMsg(m)) return null;      // обычная проза — правила режима не нужны
                return seen === 0 ? 'now' : 'justEnded';
            }
            seen++;
        }
    } catch (e) { /* ignore */ }
    return null;
}

// Соцсети/группы подаются только когда реально используются
function socialActive() {
    try {
        const s = getMeta().social;
        return !!(s && ((s.tweets || []).length || (s.igPosts || []).length || (s.ofPosts || []).length));
    } catch (e) { return false; }
}

function buildPrompt() {
    const { contacts, threads } = scanChat();
    const meta = getMeta();
    let consequenceBlock = '';
    // Последствия — часть систем: выключены, значит и в промпт не идут.
    // Сводка активности остаётся: посты она пишет и без них, а персонажам
    // полезно знать, что она выкладывала.
    try {
        const pending = getSettings().socialSystems === false ? [] : pendingConsequences();
        if (pending.length) {
            consequenceBlock = `[PENDING STORY CONSEQUENCES FROM THE PHONE — established facts, not suggestions]\n${pending.map(c => `- (${c.urgency}; visibility: ${c.visibility}) ${c.summary}${c.actors?.length ? ` Actors: ${c.actors.join(', ')}.` : ''}`).join('\n')}\nIntroduce each naturally only when compatible with location, timing and who can know it. Do not retcon, repeat the phone exchange, force {{user}}'s actions, or reveal private knowledge. Once it appears clearly in the scene, do not keep restating it.`;
        }
    } catch (e) { /* ignore */ }

    // Мэтч из приложения в контактах телефона лежит (на нём держится тред),
    // но номера у него нет — в список «у них есть твой номер» он не идёт
    let inAppKeys = new Set();
    try { inAppKeys = new Set(inAppMatchNames().map(n => keyOf(n))); } catch (e) { /* ignore */ }
    const contactLines = [];
    for (const c of contacts.values()) {
        if (inAppKeys.has(keyOf(c.name))) continue;
        // If the user renamed this contact on the phone, tell the model (it may be addressed by that name)
        const shown = meta.names && meta.names[keyOf(c.name)];
        contactLines.push(`- ${c.name}${c.number ? ` (${c.number})` : ''}${shown && shown !== c.name ? ` — saved on the phone as "${shown}"; same person` : ''}`);
    }
    let contactsBlock = contactLines.length > 0
        ? `Contacts already in {{user}}'s phone (these characters HAVE {{user}}'s number, and {{user}} has theirs):\n${contactLines.join('\n')}`
        : `{{user}}'s phone has NO contacts yet — nobody exchanged numbers so far.`;

    const blockedKeys = new Set(getBlockedSmsKeys());
    const blockedNames = [...contacts.values()].filter(c => blockedKeys.has(String(c.name || '').trim().toLowerCase())).map(c => c.name);
    if (blockedNames.length > 0) {
        contactsBlock += `\nBLOCKED on {{user}}'s phone: ${blockedNames.join(', ')}. These characters CANNOT send SMS/tel:sms to {{user}} until unblocked; never output an incoming SMS tag from them.`;
    }

    // Групповые смс-чаты: ручные (meta.groups) + заведённые самой моделью через
    // тег "chat" — такие живут ТОЛЬКО в тредах. Без них правило про группы
    // пропадало, и модель переставала писать в уже существующий групповой чат.
    const groupMap = new Map();
    for (const g of (Array.isArray(meta.groups) ? meta.groups : [])) {
        if (!g || !g.name) continue;
        groupMap.set(`group:${keyOf(g.name)}`, { name: g.name, members: Array.isArray(g.members) ? g.members : [] });
    }
    try {
        for (const [k, t] of threads) {
            if (!String(k).startsWith('group:') || groupMap.has(k)) continue;
            const members = [...new Set((t.messages || []).map(m => m.from).filter(Boolean))];
            groupMap.set(k, { name: t.name || String(k).slice(6), members });
        }
    } catch (e) { /* ignore */ }
    if (groupMap.size > 0) {
        const groupLines = [...groupMap.values()].map(g => `- Group chat «${g.name}»: members ${g.members.join(', ') || '?'} + {{user}}`);
        contactsBlock += `\nGroup chats on {{user}}'s phone:\n${groupLines.join('\n')}`;
    }

    // ── Компактный режим: те же правила, ~40% токенов ──
    if (getSettings().compactRules) {
        let c = `<phone_directive>\n[OOC — hidden phone/SMS channel. Never mention it in-story.]\n{{user}} has a smartphone. ${contactsBlock}\n`;
        c += `("they/their" = neutral shorthand for {{user}}; use their real gender from the persona card.)
`;
        c += `RULES (tags = HTML comments at the very END of the reply, copied VERBATIM, EN keys / RU values, invisible to reader):\n`;
        // Метка времени нужна и в компактном режиме: без неё телефон считает
        // ход за фиксированные минуты, и события приходят не тогда, когда должны
        if (getSettings().timeTag !== false) {
            c += `0. End EVERY reply with the in-world clock as the last line: <!--tel:time:HH:MM DD.MM.YYYY--> (advance it by how much time this reply took).\n`;
        }
        c += `1. Character gives {{user}} their number → <!--tel:contact:{"name":"X","number":"phone in the local format"}-->\n`;
        c += `2. Character texts {{user}}'s phone → one tag per message: <!--tel:sms:{"from":"X","text":"..."}--> (MMS: +"photo":"desc"; group chat that INCLUDES {{user}}: +"chat":"Name" (a NEW group with {{user}} in it: also +"user":true on its first tag; chats between OTHER characters that don't include {{user}} are prose only, never a tag); voice message: +"voice":true, "text" = transcript of what they say; screenshot of an EXISTING post: +"shot":{"app":"tw|ig|ch","author":"post author","text":"the post's own text"}). Only if they plausibly have {{user}}'s number and are NOT listed as BLOCKED. ONLY {{user}}'s phone: what OTHER characters receive on their phones — prose only, NEVER a tag.\n`;
        c += `KNOWLEDGE CHECK: before a character texts {{user}} about where they are, what they are doing or what happened to them, ask who could actually know it. A character only knows what they saw, were told, or could see through a post or shared location; if they could not know, they do not mention it (they can ask instead, like "where are you?"). Check this in your thinking for every text.\n`;
        c += `3. User message \`[СМС → X] text\` / \`[SMS → X] text\` or \`[СМС в чат «X»] text\` / \`[SMS to chat «X»] text\` = SMS from {{user}}'s phone (NOT spoken; scene paused). \`[Голосовое → X]\` / \`[Voice → X]\` = {{user}}'s VOICE message, text = transcript (the character hears {{user}}'s voice). Reply ONLY with tel:sms tags — zero visible prose. Instead: <!--tel:silent--> if they'd never even open the phone, or <!--tel:seen:{"from":"X"}--> if they'd open it, see it, and deliberately not reply (left on read). Resume prose on {{user}}'s next normal message, weaving the texting into the scene as a real event.\n`;
        c += `4. Character posts publicly → <!--tel:tweet:{"author":"X","text":"..."}--> / <!--tel:insta:{"author":"X","photo":"desc","caption":"..."}-->\n`;
        if (getSettings().groupAmbient && groupMap.size > 0) {
            c += `4b. ACTIVE GROUP CHATS: the group chats above are alive without {{user}}. When time passes or the scene allows, members may text EACH OTHER there (gossip, plans, running jokes, mentions of other members) — only the groups listed above, never invent one: <!--tel:sms:{"from":"Member","chat":"GroupName","text":"..."}--> — a short burst of 2-4 tags at most, occasionally, only when it fits. Never speak for {{user}} in them.\n`;
        }
        c += `NEVER write literal tag syntax inside <think>/reasoning — plan in plain words; each tag exactly once, in the final reply. Never paraphrase tags into visible text.\n`;
        let socialC = '';
        try { socialC = getSocialActivitySummary(); } catch (e) { /* ignore */ }
        if (socialC) c += `\n[{{user}}'S RECENT SOCIAL ACTIVITY — characters who follow them may react:]\n${socialC}\n`;
        if (consequenceBlock) c += `\n${consequenceBlock}\n`;
        try {
            const bankRule = bankInjectRule();
            if (bankRule) c += `\n${bankRule}\n`;
            const bankSum = getBankSummaryLine();
            if (bankSum) c += `${bankSum}\n`;
        } catch (e) { /* ignore */ }
        try {
            const chan = channelInjectLine();
            if (chan) c += `[{{user}}'S CHANNELS] ${chan}\n5. A channel they follow publishes → <!--tel:chan:{"channel":"Name","text":"the post","photo":"what the picture shows, or omit"}-->. Never into their own channel.\n`;
        } catch (e) { /* ignore */ }
        try {
            if (getPlans().length) {
                c += `6. They agreed on a date/meeting → <!--tel:plan:{"date":"DD.MM.YYYY","time":"19:00","text":"...","who":"user|char|both"}-->\n`;
                const plans = plansInjectLine();
                if (plans) c += `\n${plans}\n`;
            }
        } catch (e) { /* ignore */ }
        try {
            const workLine = workInjectLine();
            if (workLine) c += `\n[{{user}}'S JOB]\n${workLine}\n`;
        } catch (e) { /* ignore */ }
        try {
            const notesBlock = notesInjectBlock();
            if (notesBlock) c += `\n${notesBlock}\n`;
        } catch (e) { /* ignore */ }
        try {
            const live = twitchInjectLine();
            if (live) c += `\n${live}\n`;
        } catch (e) { /* ignore */ }
        try {
            const anon = anonInjectLine();
            if (anon) c += `\n${anon}\n`;
        } catch (e) { /* ignore */ }
        try {
            const tin = tinderInjectLine(phoneTurnState() !== null);
            if (tin) c += `\n${tin}\n`;
        } catch (e) { /* ignore */ }
        c += `NEVER write <!--tel:log--> or lines starting with «[World event» or «[Событие мира» — that is the app's own journal format; a reply containing it gets hidden from the reader.\n`;
        // User override wins; then era-aware hint; then the built-in gen-z line.
        const _voiceOverrideC = (getSettings().textingVoiceOverride || '').trim();
        const _eraHintC = eraTextspeakHint();
        if (_voiceOverrideC) {
            c += _voiceOverrideC + '\n';
        } else if (_eraHintC) {
            c += _eraHintC + '\n';
        } else {
            c += `TEXTING VOICE — text/tweet/caption/chan/tinder message content is gen-z texting, not prose: all lowercase always (incl. "i"), no end punctuation, light slang (u, ur, rn, ngl, fr, lowkey, tbh, istg, no cap, iykyk...), occasional elongation ("soooo") or emoji/caps for genuine emotion, phone-length messages (split into multiple tags if they'd double-text). Default for casual characters; formal/older characters can text properly instead.\n`;
        }
        // Extra instructions appended by the user, applied last so they can shade
        // anything above. Empty by default.
        const _extraC = (getSettings().extraPrompt || '').trim();
        if (_extraC) c += `\n${_extraC}\n`;
        c += `</phone_directive>`;
        return c;
    }

    const phoneTurn = phoneTurnState();
    const hasGroups = groupMap.size > 0;
    const social = socialActive();

    let p = `<phone_directive>\n`;
    p += `[OOC — hidden phone/SMS channel for the app. Not part of the story; never mention or react to it in-character.]\n`;
    p += `{{user}} owns a smartphone. ${contactsBlock}\n`;
    // Местоимения в директиве нейтральные: пол игрока берётся из карточки
    // персоны, а не задаётся здесь — иначе модель обращается к нему чужим родом
    p += `("they/their" below is neutral shorthand for {{user}} — in your own text use {{user}}'s actual gender from the persona card.)\n\n`;

    // Часы сюжета. Без них телефон считает ход ролевой за фиксированные минуты
    // и события (доставка, платежи) приходят не тогда, когда должны.
    if (getSettings().timeTag !== false) {
        p += `[RULE 0 — CLOCK] End EVERY reply with the in-world time as the very last line, VERBATIM:\n`;
        p += `<!--tel:time:HH:MM DD.MM.YYYY-->\n`;
        p += `Advance it realistically from the previous one by how much time this reply actually takes; keep the date consistent with the story.\n\n`;
    }

    // Базовые правила нужны всегда: номер могут дать и смс прислать в любой ход
    p += `[RULE 1 — CONTACT TAG] If in THIS reply a character gives {{user}} their own number (says it, writes it down, exchanges numbers), append at the very END, on its own line, VERBATIM:\n`;
    p += `<!--tel:contact:{"name":"CharacterName","number":"+7 9XX XXX-XX-XX"}-->\n`;
    p += `Invent a plausible number if the story has none, in the phone format of the country where the story takes place (the example above shows the TAG shape, not the country). One tag per NEW contact; never re-add those listed above.\n\n`;

    p += `[RULE 2 — SMS TAG] If in THIS reply a character texts {{user}}'s phone, append ONE hidden comment PER message at the very END:\n`;
    p += `<!--tel:sms:{"from":"CharacterName","text":"the exact message text"}-->\n`;
    p += `Optional fields: "shot":{"app":"tw|ig|ch","author":"who posted it","text":"the post's own text"} — they forward a SCREENSHOT of a post that ALREADY exists (a tweet, an Instagram post, a channel post they or {{user}} can see); quote enough of its text for the app to find it · "photo":"what the photo shows" (MMS) · "voice":true — then "text" is the transcript of what they SAY, spoken register (use when it fits the moment, not every message)${hasGroups ? ' · "chat":"GroupChatName" for a group chat, where several members may text in a row (one tag each)' : ''}.\n`;
    p += `You may also narrate the buzz in prose and show the text in your usual visible style (backticks). Duplicate as a tag ONLY what {{user}} receives. Only characters who plausibly have {{user}}'s number can text {{user}}.\n`;
    p += `NEVER emit a tel:sms whose "from" is {{user}} — their own messages are sent from the app, not written by you.\n`;
    p += `CRITICAL SCOPE: tel:sms is EXCLUSIVELY for messages arriving on {{user}}'s OWN phone. What ANY other character (including yours) gets on THEIR phone — prose only, NEVER a tag; if tagged anyway it MUST carry "to":"RecipientName" so the app discards it.\n`;
    p += `[GROUP CHAT SCOPE] This is {{user}}'s phone, not a shared one. A "chat" (group) tag is ONLY for a group chat that INCLUDES {{user}} as a member: ${hasGroups ? 'one of the group chats listed above, or ' : ''}a NEW group that a character creates with {{user}} in it (put "user":true on that new group's first tag). Group chats between OTHER characters that do not include {{user}} (cousins texting each other, a friend group, a team chat, a family chat) happen off-screen: write them in prose or leave them out, NEVER as a tel:sms tag, and never say or imply that {{user}} was added to or can see them. {{user}} is not in a group chat unless the story or the list above says so.\n`;
    p += `KNOWLEDGE CHECK: before a character texts {{user}} about where they are, what they are doing, or what happened to them, ask who could actually know it. A character only knows what they saw themselves, were told, or could see through a post or shared location. If they could not have known (e.g. {{user}} is alone in a shop and told nobody, yet the text says they are at the mall), the character must not mention it, and may ask instead ("where are you?"). Check this in your thinking for every text before sending it.\n\n`;
    p += `[LEFT ON READ] Not only during phone-only turns: any time a character would glance at an unanswered text from {{user}} in the middle of a normal scene and choose not to reply, append <!--tel:seen:{"from":"CharacterName"}--> (or "chat":"GroupChatName") at the END — this flips {{user}}'s last message from "Delivered" to "Read" with no new message, letting {{user}} feel ignored/avoided in-story. Use sparingly and only when it fits the character's mood or relationship dynamic.\n\n`;

    // User override wins; then era-aware hint; then the built-in gen-z line.
    const _voiceOverride = (getSettings().textingVoiceOverride || '').trim();
    const _eraHint = eraTextspeakHint();
    if (_voiceOverride) {
        p += _voiceOverride + '\n\n';
    } else if (_eraHint) {
        p += _eraHint + '\n\n';
    } else {
        p += `[TEXTING VOICE] The "text"/"caption" content of every tel:sms, tel:tweet, tel:insta, tel:chan, and Tinder message is typed on a phone, not written prose — it needs to read like an actual text, not a formal sentence with the caps and periods swapped out. All lowercase, always, including "i" and the start of the message — not optional. Drop the period at the end of a thought; use commas rarely. Contract and clip words the way real typing does: u, ur, rn, ngl, fr, lowkey/highkey, ong, ts, tbh, istg, deadass, no cap, bet, say less, iykyk, wyd, hbu, omw, idk, ig — pull from this pool, don't force one into every line. Elongate for emphasis sometimes ("soooo", "pleaseee"). Emoji and reaction-caps ("NOOO", "???", "LMAOO") are fair game for genuine emotional beats but shouldn't be in every message. Keep messages phone-length — a few words to a short sentence — splitting into multiple tags rather than one long paragraph if the character would double/triple text. This is the DEFAULT voice for casual characters; an older, more formal, or professional-context character (a channel's official post, say) can write properly instead.\n\n`;
    }

    if (getSettings().groupAmbient && hasGroups) {
        p += `[ACTIVE GROUP CHATS] The group chats listed above are alive on their own — they are not only about {{user}}. When time passes or the scene allows (a quiet moment, a scene change, an evening), group members may text EACH OTHER in those chats even when {{user}} is not part of the exchange: gossip, plans, running jokes, reacting to each other's lives, mentioning other members. Output one <!--tel:sms:{"from":"MemberName","chat":"GroupChatName","text":"..."}--> tag per message at the END, same format as any group message. Keep it occasional and short — a burst of 2-4 messages at most per reply, only when it fits the scene and each member's personality. Never write messages as {{user}}, and members who are not in that group cannot appear in it. Only use the groups listed above — never invent a new group chat for this, and never put {{user}}'s characters' private chats between OTHER people here.\n\n`;
    }

    // Самый жирный блок — только в телефонный ход
    if (phoneTurn === 'now') {
        p += `[RULE 3 — PHONE-ONLY MODE — ACTIVE NOW] Their last message came FROM THEIR PHONE: \`[СМС → Name]\`/\`[SMS → Name]\` (direct), \`[СМС в чат «Name»]\`/\`[SMS to chat «Name»]\` (group — reply as its members, each with "chat"), \`[Голосовое → Name]\`/\`[Voice → Name]\` (voice message: text is the transcript, the character HEARS {{user}}'s voice), \`*фото*\`/\`*photo*\` (photo attached — look at it if you can see images).\n`;
        p += `It is NOT spoken aloud and the RP scene is PAUSED. Your reply MUST be ONLY hidden tags — zero visible prose, narration or actions:\n`;
        p += `- 1-5 <!--tel:sms:...--> tags in the character's own texting voice: short, informal, realistic pacing.\n`;
        p += `- If they realistically would NOT reply now (asleep, busy, offended, phone off — phone never opened), output exactly: <!--tel:silent-->\n`;
        p += `- If they WOULD open the phone and see the message, but choose not to answer right now (busy, thinking, avoiding, playing it cool, mad, distracted) — this is being "left on read": output <!--tel:seen:{"from":"CharacterName"}--> (or "chat":"GroupChatName" for a group) instead of an sms tag. This marks the message as seen without sending a reply — different from tel:silent, which means the phone was never even opened.\n\n`;
    } else if (phoneTurn === 'justEnded') {
        p += `[RULE 3 — RESUMING AFTER TEXTING] The previous exchange happened on {{user}}'s phone. Weave it into the scene as a real event: {{user}} was holding the phone, reading and typing — it took time and attention, and others present may have noticed. Do NOT resume as if nothing happened.\n\n`;
    }

    // Соцсети — только когда ими реально пользуются
    if (social) {
        p += `[RULE 4 — SOCIAL TAGS] If a character posts publicly as a story event, append at the END:\n`;
        p += `<!--tel:tweet:{"author":"CharacterName","text":"tweet text"}--> / <!--tel:insta:{"author":"CharacterName","photo":"short visual description","caption":"caption text"}-->\n`;
        p += `Only when the story actually involves posting — do not spam. NEVER post as {{user}}: their own posts are written by them in the app, and a tag with their name is discarded. Text/caption follows the TEXTING VOICE rule above.\n`;
    }

    let socialSummary = '';
    try { socialSummary = getSocialActivitySummary(); } catch (e) { /* ignore */ }
    if (socialSummary) {
        p += `\n[{{user}}'S RECENT SOCIAL MEDIA ACTIVITY] Characters who follow them may have seen these and can react naturally:\n${socialSummary}\n`;
    }
    if (consequenceBlock) p += `\n${consequenceBlock}\n`;

    // Банк — правило + сводка ТОЛЬКО если приложение реально используется
    try {
        const bankRule = bankInjectRule();
        if (bankRule) {
            p += `\n${bankRule}\n`;
            const bankSum = getBankSummaryLine();
            if (bankSum) p += `[{{user}}'S FINANCES] ${bankSum}\n`;
        }
    } catch (e) { /* ignore */ }
    // Каналы — одной строкой, только если она их завела или на что-то подписана.
    // Правило про тег идёт следом: чужие каналы ведёт модель, свой — она сама.
    try {
        const chan = channelInjectLine();
        if (chan) {
            p += `\n[{{user}}'S CHANNELS] ${chan}\n`;
            p += `[RULE 5 — CHANNEL POST] When a channel above would really publish something about what is happening now (news, a warning, the blogger's own remark), append at the END: <!--tel:chan:{"channel":"exact channel name","text":"the post as that channel writes it","photo":"one line of what the picture shows — or omit the field"}-->\n`;
            p += `A channel not listed above may appear this way too — give it a plain "channel" name and the app adds it. NEVER post into {{user}}'s OWN channel: those are written by them in the app, and such a tag is discarded. Do not spam: at most 1-2 channel posts per reply, and only when the story gives a reason. A casual personal blog's "text" follows TEXTING VOICE above; a news/official channel writes properly instead.\n`;
        }
    } catch (e) { /* ignore */ }
    // Календарь: правило ставим, только когда планы вообще заведены —
    // пустой календарь не должен занимать место в директиве
    try {
        if (getPlans().length) p += `\n${plansInjectRule()}\n`;
        const plans = plansInjectLine();
        if (plans) p += `\n${plans}\n`;
    } catch (e) { /* ignore */ }
    // Work: characters who know {{user}} may ask about it
    try {
        const workLine = workInjectLine();
        if (workLine) p += `\n[{{user}}'S JOB — established fact]\n${workLine}\n`;
    } catch (e) { /* ignore */ }
    // Заметки — только расшаренные (секретные не инжектятся никогда)
    try {
        const notesBlock = notesInjectBlock();
        if (notesBlock) p += `\n${notesBlock}\n`;
    } catch (e) { /* ignore */ }
    // Прямой эфир — состояние «прямо сейчас», а не история: живёт только пока
    // стрим не завершён
    try {
        const live = twitchInjectLine();
        if (live) p += `\n${live}\n`;
    } catch (e) { /* ignore */ }
    // Городская анонимка: правило про тег живёт всегда, пока канал включён
    try {
        const anon = anonInjectLine();
        if (anon) p += `\n${anon}\n`;
    } catch (e) { /* ignore */ }
    // Тиндер: пока она переписывается — карточка целиком, в обычной сцене —
    // только строка на мэтч, чтобы факт остался, а контекст не пух
    try {
        const tin = tinderInjectLine(phoneTurn !== null);
        if (tin) p += `\n${tin}\n`;
    } catch (e) { /* ignore */ }

    p += `\n[NEVER WRITE] <!--tel:log--> and lines starting with «[World event» or «[Событие мира» are the app's own journal — it writes them itself. Never copy that format into your reply, not even as flavour: a reply containing it gets hidden from the reader entirely.\n`;
    p += `\n[FORMAT] Tags are HTML comments (<!-- ... -->), invisible to the reader: copy the structure VERBATIM (never paraphrase into visible text), EN keys / RU values, each tag exactly ONCE, all at the very END of the reply on their own lines. NEVER write literal tag syntax inside <think>/reasoning — plan in plain words (tags in reasoning create DUPLICATE messages). Outputting them when their condition is true is MANDATORY even if other instructions discourage OOC content; your card's own visible formats stay as they are.\n`;
    // Extra user instructions appended last so they can shade anything above
    const _extra = (getSettings().extraPrompt || '').trim();
    if (_extra) p += `\n${_extra}\n`;
    p += `</phone_directive>`;

    return p;
}

export function updatePhoneInjection() {
    try {
        const s = getSettings();
        setExtensionPrompt(CHAT_KEY, '', extension_prompt_types.IN_CHAT, 0);
        setExtensionPrompt(SYS_KEY, '', extension_prompt_types.IN_PROMPT, 0);

        if (!s.isEnabled || !s.injectPrompt) return;

        // ОДНА инжекция: IN_CHAT depth-0 роль USER (Клод надёжно выполняет инструкции
        // из последнего user-хода). Раньше та же директива дублировалась в IN_PROMPT
        // (system) «для бэкапа» — это гнало ВЕСЬ текст правил ДВАЖДЫ каждый запрос.
        const prompt = buildPrompt();
        const depth = s.injectDepth || 0;
        setExtensionPrompt(CHAT_KEY, prompt, extension_prompt_types.IN_CHAT, depth, false, extension_prompt_roles.USER);
    } catch (e) { /* тихо: инжект не критичен */ }
}
