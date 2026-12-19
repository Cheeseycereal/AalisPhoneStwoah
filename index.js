import { eventSource, event_types, saveSettingsDebounced } from '../../../../script.js';
import { getSettings, GP_VERSION, invalidateChatCache, factoryReset, wipePhoneTraces } from './state.js';
import { ERAS, getEra } from './era.js';
import { updatePhoneInjection } from './prompts.js';
import { initUI, checkNewIncoming, resetIncomingCounters, updateFabBadge, render, isPhoneOpen, closePhone, applySkin, applyWallpaper, applyChatHiding, toast, notifyBankReminders, notifyDeliveries, deliverScamSms } from './ui.js';
import { harvestSocialTags, setUserHandle, getUserHandle, listIigProfiles, listIigStyles, listImageBuckets, currentExtModel, stripFakeJournal, resetImageExtCache } from './social.js';
import { harvestBankTags } from './bank.js';
import { harvestWorkTags } from './work.js';
import { harvestPlanTags } from './plans.js';
import { harvestChannelTags, harvestAnonTags, harvestAnonBust, ANON_NAME } from './channels.js';
import { maybeScamSms } from './scam.js';
import { trDom } from './i18n.js';
import { buildReport, clearLog } from './debug-log.js';

// ── CSS ──
const cssId = 'glassphone-css';
if (!document.getElementById(cssId)) {
    const link = document.createElement('link');
    link.id = cssId;
    link.rel = 'stylesheet';
    // Путь берём от самого модуля: папку расширения можно переименовать,
    // стили всё равно найдутся (жёсткий путь ломался после переименования)
    link.href = new URL('./style.css', import.meta.url).href + '?t=' + Date.now();
    document.head.appendChild(link);
}

// ── Панель настроек в Extensions ──
function setupSettingsPanel() {
    const s = getSettings();
    const html = `
<div class="inline-drawer gp-settings-panel" id="gp-settings-drawer">
    <div class="inline-drawer-toggle inline-drawer-header gp-settings-header">
        <div class="gp-settings-title">
            <span class="gp-settings-status-dot" aria-hidden="true"></span>
            <span><b>Телефон</b><small id="gp-settings-status"></small></span>
        </div>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content gp-settings-body">
        <div class="gp-settings-quick">
            <label><input type="checkbox" id="gp-set-enabled" ${s.isEnabled ? 'checked' : ''}><span>Включено</span></label>
            <label><input type="checkbox" id="gp-set-fab" ${s.showFab ? 'checked' : ''}><span>Плавающая кнопка</span></label>
            <label><input type="checkbox" id="gp-set-inject" ${s.injectPrompt ? 'checked' : ''}><span>Инструкции для модели</span></label>
        </div>

        <details class="gp-settings-group">
            <summary><i class="fa-solid fa-clock-rotate-left"></i><span><b>Era</b><small>Y2K time-period preset — reshapes the phone and the apps that exist</small></span><i class="fa-solid fa-chevron-down gp-settings-chevron"></i></summary>
            <div class="gp-settings-group-body gp-settings-grid">
                <div class="gp-settings-wide gp-settings-note">Picks a time period for the whole phone. "Modern" is everything as usual. Y2K eras hide apps that didn't exist yet (nothing is deleted; apps come back when the era allows them) and switch the AI's texting voice to period slang / emoticons. Changing era can also suggest the matching phone shell.</div>
                <label class="gp-settings-field gp-settings-wide"><span>Era</span><select id="gp-set-era" class="text_pole">
                    <option value="modern" ${(s.era || 'modern') === 'modern' ? 'selected' : ''}>Modern — present day · everything on</option>
                    <option value="y2k-early" ${s.era === 'y2k-early' ? 'selected' : ''}>Early Y2K — 2000–2004 · flip phone, SMS only</option>
                    <option value="y2k-mid" ${s.era === 'y2k-mid' ? 'selected' : ''}>Mid Y2K — 2005–2008 · Sidekick, early blogs</option>
                    <option value="y2k-late" ${s.era === 'y2k-late' ? 'selected' : ''}>Late Y2K — 2009–2011 · BlackBerry, early Twitter</option>
                </select></label>
                <div class="gp-settings-wide gp-settings-note" id="gp-era-hint" style="opacity:.75"></div>
                <div class="gp-settings-checks gp-settings-wide">
                    <label><input type="checkbox" id="gp-set-stricte" ${s.strictEra ? 'checked' : ''}><span>Strict era — hide apps that didn't exist yet in this era</span></label>
                </div>
                <div class="gp-settings-wide gp-settings-note" style="opacity:.6">Off by default: era is vibes-only (texting voice + default shell). All apps stay on your home screen so you can have an Instagram on a flip phone if you want.</div>
            </div>
        </details>

        <details class="gp-settings-group">
            <summary><i class="fa-solid fa-wand-sparkles"></i><span><b>Prompts</b><small>Edit what the extension tells the model</small></span><i class="fa-solid fa-chevron-down gp-settings-chevron"></i></summary>
            <div class="gp-settings-group-body gp-settings-grid">
                <div class="gp-settings-wide gp-settings-note">Power-user overrides for the phone directive. Leave empty to use the extension's own defaults. Edits here apply to every chat and take effect on the next message.</div>
                <label class="gp-settings-field gp-settings-wide"><span>Texting voice override</span><textarea id="gp-set-voiceover" class="text_pole" rows="6" placeholder="Leave empty to use the auto texting voice (modern gen-z, or the era voice if a Y2K era is on). Fill in to replace it with your own — e.g. a specific slang list, formal register, bilingual code-switching, etc."></textarea><small>Replaces the [TEXTING VOICE] block for every message/post/caption.</small></label>
                <label class="gp-settings-field gp-settings-wide"><span>Extra instructions</span><textarea id="gp-set-extraprompt" class="text_pole" rows="6" placeholder="Appended to the end of the phone directive on every reply. Use for standing instructions — e.g. 'NPCs should sign off with their first initial', 'use UK English', 'always address the user as babe'."></textarea><small>Added at the end — can shade or override anything above.</small></label>
                <div class="gp-settings-wide gp-settings-align-end"><button class="menu_button" id="gp-prompts-reset" type="button">Reset both to default</button></div>
            </div>
        </details>

        <details class="gp-settings-group">
            <summary><i class="fa-solid fa-layer-group"></i><span><b>Модель и контекст</b><small>Профиль, история и параметры ответа</small></span><i class="fa-solid fa-chevron-down gp-settings-chevron"></i></summary>
            <div class="gp-settings-group-body gp-settings-grid">
                <label class="gp-settings-field"><span>Глубина инжекта</span><input type="number" id="gp-set-depth" class="text_pole gp-settings-number" min="0" max="100" step="1" value="${Math.max(0, Number(s.injectDepth) || 0)}"><small>0 — перед последним ходом</small></label>
                <label class="gp-settings-field"><span>Макс. длина ответа</span><input type="number" id="gp-set-maxtokens" class="text_pole gp-settings-number" min="0" max="32000" step="256" value="${s.socialMaxTokens || 0}"><small>0 = авто</small></label>
                <label class="gp-settings-field gp-settings-wide"><span>Профиль для соцсетей</span><span class="gp-settings-control-row"><select id="gp-set-profile" class="text_pole"></select><button class="menu_button gp-settings-icon-button" id="gp-profile-test" type="button" title="Проверить профиль (маленький запрос)" aria-label="Проверить профиль (маленький запрос)"><i class="fa-solid fa-plug-circle-check"></i></button></span></label>
                <label class="gp-settings-field gp-settings-wide"><span>Photo captioning profile</span><span class="gp-settings-control-row"><select id="gp-set-capprofile" class="text_pole"></select><button class="menu_button gp-settings-icon-button" id="gp-cap-test" type="button" title="Test photo captioning (sends a tiny test picture)" aria-label="Test photo captioning (sends a tiny test picture)"><i class="fa-solid fa-image"></i></button></span><small>Only used to look at photos. Pick a vision model here (for example Gemini) and keep your regular model for writing. Leave on "Same as socials" if your main model can see images.</small></label>
                <label class="gp-settings-field"><span>Контекст соцсетей</span><select id="gp-set-ctxmode" class="text_pole"><option value="rich" ${s.socialContextMode !== 'lite' ? 'selected' : ''}>История + лорбук + карточка бота</option><option value="lite" ${s.socialContextMode === 'lite' ? 'selected' : ''}>Изолированно (только срез чата)</option></select></label>
                <label class="gp-settings-field"><span>Твой ник (@)</span><input type="text" id="gp-set-handle" class="text_pole" maxlength="21" placeholder="авто из имени"></label>
                <label class="gp-settings-field"><span>Узнать автора анонимки</span><input type="number" id="gp-set-anonprice" class="text_pole gp-settings-number" min="0" step="100" value="${Number(s.anonRevealPrice) || 2500}"><small>цена первого имени, дальше растёт</small></label>
                <div class="gp-settings-checks gp-settings-wide">
                    <label><input type="checkbox" id="gp-set-hide" ${s.hideSmsInChat !== false ? 'checked' : ''}><span>Скрывать смс-переписку из ленты чата</span></label>
                    <label><input type="checkbox" id="gp-set-confirmprofile" ${s.confirmAutoProfile !== false ? 'checked' : ''}><span>Confirm before auto-generating a character's Instagram profile</span></label>
                    <label><input type="checkbox" id="gp-set-ofenabled" ${s.ofEnabled !== false ? 'checked' : ''}><span>Show the OnlyFans app</span></label>
                    <label><input type="checkbox" id="gp-set-workenabled" ${s.workEnabled ? 'checked' : ''}><span>Work app — jobs, shifts and promotions (a shift costs one generation when you press the button)</span></label>
                    <label><input type="checkbox" id="gp-set-groupambient" ${s.groupAmbient ? 'checked' : ''}><span>Active group chats — members text each other without you (uses tokens)</span></label>
                    <label><input type="checkbox" id="gp-set-scam" ${s.scamEnabled !== false ? 'checked' : ''}><span>Спам и мошенники в смс</span></label>
                    <label><input type="checkbox" id="gp-set-anon" ${s.anonChannel !== false ? 'checked' : ''}><span>Анонимка «Подслушано» в каналах</span></label>
                    <label><input type="checkbox" id="gp-set-prefill" ${s.usePrefill ? 'checked' : ''}><span>Префилл ответа</span></label>
                    <label><input type="checkbox" id="gp-set-figspaces" ${s.useFigureSpaces ? 'checked' : ''}><span>Фигурные пробелы в ответе</span></label>
                </div>
            </div>
        </details>

        <details class="gp-settings-group">
            <summary><i class="fa-solid fa-image"></i><span><b>Изображения</b><small>Модель, формат и промпты</small></span><i class="fa-solid fa-chevron-down gp-settings-chevron"></i></summary>
            <div class="gp-settings-group-body gp-settings-grid">
                <label class="gp-settings-field gp-settings-wide"><span>Image source</span><select id="gp-set-imgbackend" class="text_pole">
                    <option value="st">SillyTavern Image Generation (uses your ST settings)</option>
                    <option value="auto">Direct API / other image extension</option>
                </select></label>
                <div class="gp-settings-wide gp-settings-note gp-img-st-note">Uses the Image Generation panel already set up in SillyTavern (source, model, style). Model and aspect ratio are chosen there. Make sure that extension is enabled and works with /sd.</div>
                <div class="gp-settings-wide gp-settings-note gp-img-direct">Direct connection — no separate image-gen extension needed. Fill these in and the phone draws its own images.</div>
                <label class="gp-settings-field gp-img-direct"><span>Image API type</span><select id="gp-set-imgapitype" class="text_pole">
                    <option value="openai">OpenAI-compatible</option>
                    <option value="gemini">Google Gemini</option>
                    <option value="naistera">NovelAI (naistera)</option>
                </select></label>
                <label class="gp-settings-field gp-img-direct"><span>Image API endpoint</span><input type="text" id="gp-set-imgendpoint" class="text_pole" placeholder="https://..."></label>
                <label class="gp-settings-field gp-settings-wide gp-img-direct"><span>Image API key</span><input type="password" id="gp-set-imgkey" class="text_pole" placeholder="sk-..." autocomplete="new-password"></label>
                <label class="gp-settings-field gp-settings-wide gp-img-direct"><span>Модель картинок</span><span class="gp-settings-control-row"><input type="text" id="gp-set-imgmodel" class="text_pole" list="gp-imgmodels" placeholder="model id (required)"><datalist id="gp-imgmodels"></datalist><button class="menu_button gp-settings-icon-button" id="gp-imgmodel-refresh" type="button" title="Загрузить список моделей" aria-label="Загрузить список моделей"><i class="fa-solid fa-rotate"></i></button></span></label>
                <label class="gp-settings-field gp-hidden" id="gp-imgcfg-row"><span>Картинко-расширение</span><select id="gp-set-imgcfg" class="text_pole"></select></label>
                <label class="gp-settings-field gp-img-direct"><span>Профиль картинко-расширения</span><select id="gp-set-imgprofile" class="text_pole"></select></label>
                <label class="gp-settings-field gp-img-direct"><span>Стиль картинок телефона</span><select id="gp-set-imgstyle" class="text_pole"></select></label>
                <div class="gp-settings-checks gp-settings-wide">
                    <label><input type="checkbox" id="gp-set-square" ${s.imageGenSquare !== false ? 'checked' : ''}><span>Картинки постов — квадрат 1:1</span></label>
                    <label><input type="checkbox" id="gp-set-tagmode" ${s.imgTagMode ? 'checked' : ''}><span>Booru-теги (для NovelAI/аниме-моделей)</span></label>
                </div>
                <label class="gp-settings-field"><span>Публичные посты</span><textarea id="gp-set-imgprompt-ig" class="text_pole" rows="3"></textarea></label>
                <label class="gp-settings-field"><span>Закрытые посты</span><textarea id="gp-set-imgprompt-of" class="text_pole" rows="3"></textarea></label>
                <label class="gp-settings-field"><span>Твич: чужой эфир</span><textarea id="gp-set-imgprompt-twwatch" class="text_pole" rows="3"></textarea></label>
                <label class="gp-settings-field"><span>Твич: свой эфир</span><textarea id="gp-set-imgprompt-twmy" class="text_pole" rows="3"></textarea></label>
                <div class="gp-settings-wide gp-settings-align-end"><button id="gp-imgprompt-apply" type="button" class="menu_button">Применить</button></div>
            </div>
        </details>

        <details class="gp-settings-group">
            <summary><i class="fa-solid fa-sliders"></i><span><b>Поведение</b><small>Журнал, инжект и плавающая кнопка</small></span><i class="fa-solid fa-chevron-down gp-settings-chevron"></i></summary>
            <div class="gp-settings-group-body">
                <div class="gp-settings-checks">
                    <label><input type="checkbox" id="gp-set-sociallog" ${s.socialLogToChat !== false ? 'checked' : ''}><span>Журнал соцсетей в чат</span></label>
                    <label><input type="checkbox" id="gp-set-compact" ${s.compactRules ? 'checked' : ''}><span>Компактные правила в инжекте</span></label>
                    <label><input type="checkbox" id="gp-set-safearea" ${s.forceSafeArea ? 'checked' : ''}><span>Экран с системной панелью (сдвинуть телефон)</span></label>
                </div>
                <div class="gp-settings-actions">
                    <button class="menu_button gp-settings-reset" id="gp-reset-fab" type="button">Сбросить позицию кнопки</button>
                    <button class="menu_button gp-settings-reset" id="gp-show-report" type="button">Отчёт: последние действия</button>
                    <button class="menu_button gp-settings-reset gp-settings-danger" id="gp-wipe-chat" type="button">Очистить телефон в этом чате</button>
                    <button class="menu_button gp-settings-reset gp-settings-danger" id="gp-factory-reset" type="button">Сброс к заводским настройкам</button>
                </div>
                <pre id="gp-report-box" class="gp-report-box" hidden></pre>
            </div>
        </details>

        <div class="gp-settings-footer"><small id="gp-version-label"></small></div>
    </div>
</div>`;
    $('#extensions_settings2').append(html);
    // Значения назначаются как свойства DOM, не интерполируются в HTML:
    // кавычки и </textarea> в пользовательских промптах/CSS безопасны.
    $('#gp-set-imgbackend').val(s.imageBackend === 'auto' ? 'auto' : 'st');
    const syncImgBackendUi = () => {
        const isSt = ($('#gp-set-imgbackend').val() || 'st') === 'st';
        $('#gp-settings-drawer .gp-img-direct').toggleClass('gp-hidden', isSt);
        $('#gp-settings-drawer .gp-img-st-note').toggleClass('gp-hidden', !isSt);
    };
    syncImgBackendUi();
    $('#gp-set-imgbackend').on('change', function () {
        getSettings().imageBackend = this.value === 'auto' ? 'auto' : 'st';
        saveSettingsDebounced();
        resetImageExtCache();
        syncImgBackendUi();
    });
    $('#gp-set-imgapitype').val(s.imageApiType || 'openai');
    $('#gp-set-imgendpoint').val(s.imageApiEndpoint || '');
    $('#gp-set-imgkey').val(s.imageApiKey || '');
    $('#gp-set-imgmodel').val(s.imageGenModel || '');
    $('#gp-set-imgprompt-ig').val(s.imgPromptIg || '');
    $('#gp-set-imgprompt-of').val(s.imgPromptOf || '');
    $('#gp-set-imgprompt-twwatch').val(s.imgPromptTwWatch || '');
    $('#gp-set-imgprompt-twmy').val(s.imgPromptTwMy || '');
    // Источник настроек картинок. Строку показываем, только когда установлено
    // несколько расширений — иначе выбирать не из чего.
    {
        const sel = $('#gp-set-imgcfg');
        const buckets = listImageBuckets();
        $('#gp-imgcfg-row').toggleClass('gp-hidden', buckets.length < 2);
        sel.empty().append(`<option value="">Detect automatically</option>`);
        for (const b of buckets) {
            const note = b.ready ? (b.model || b.apiType) : 'not configured';
            sel.append($('<option>').val(b.key).text(`${b.key} — ${note}`));
        }
        if (s.imageCfgKey && !buckets.some(b => b.key === s.imageCfgKey)) s.imageCfgKey = '';
        sel.val(s.imageCfgKey || '');
        sel.off('change.gp').on('change.gp', function () {
            getSettings().imageCfgKey = String($(this).val() || '');
            $('#gp-imgmodels').empty();   // модели и профили относятся к прежнему расширению
            // Профили и стили принадлежат прежнему расширению — сбрасываем,
            // иначе телефон рисовал бы чужими настройками
            getSettings().imageGenProfileId = '';
            getSettings().imageGenStyleId = '';
            saveSettingsDebounced();
            $('#gp-set-imgprofile').empty().append($('<option>').val('').text('Как в основном чате'));
            $('#gp-set-imgstyle').empty().append($('<option>').val('').text('Как в основном чате'));
        });
    }
    // Профили подключения картинко-расширения (общее ведро всех форков).
    // '' = телефон рисует через активный профиль основного чата
    {
        const sel = $('#gp-set-imgprofile');
        const profiles = listIigProfiles();
        sel.empty().append(`<option value="">Как в основном чате</option>`);
        for (const p of profiles) sel.append($('<option>').val(p.id).text(p.name));
        if (s.imageGenProfileId && !profiles.some(p => p.id === s.imageGenProfileId)) {
            s.imageGenProfileId = ''; // профиль удалили в расширении — тихий сброс
        }
        sel.val(s.imageGenProfileId || '');
        sel.off('change.gp').on('change.gp', function () {
            getSettings().imageGenProfileId = String($(this).val() || '');
            $('#gp-imgmodels').empty(); // список моделей от старого профиля устарел — ↻ перечитает
            saveSettingsDebounced();
        });
    }
    // Стиль картинок для телефона (стили расширения глобальные — не в профилях)
    {
        const sel = $('#gp-set-imgstyle');
        const styles = listIigStyles();
        sel.empty().append(`<option value="">Как в основном чате</option>`);
        for (const p of styles) sel.append($('<option>').val(p.id).text(p.name));
        if (s.imageGenStyleId && !styles.some(p => p.id === s.imageGenStyleId)) {
            s.imageGenStyleId = ''; // стиль удалили в расширении — тихий сброс
        }
        sel.val(s.imageGenStyleId || '');
        sel.off('change.gp').on('change.gp', function () {
            getSettings().imageGenStyleId = String($(this).val() || '');
            saveSettingsDebounced();
        });
    }
    // Личная версия: язык всегда en, переключатель убран — перевод панели
    // остаётся один раз, «обратимости» больше не нужно.
    const translatePanel = () => { try { trDom(document.getElementById('gp-settings-drawer')); } catch (e) { /* ignore */ } };
    const updatePanelStatus = () => {
        const enabled = getSettings().isEnabled;
        const status = document.getElementById('gp-settings-status');
        document.getElementById('gp-settings-drawer')?.classList.toggle('gp-settings-disabled', !enabled);
        if (status) status.textContent = enabled ? 'Enabled' : 'Disabled';
    };
    translatePanel();
    updatePanelStatus();
    $('#gp-set-enabled').on('change', function () {
        getSettings().isEnabled = this.checked;
        saveSettingsDebounced();
        updatePhoneInjection();
        updateFabBadge();
        updatePanelStatus();
    });
    $('#gp-set-fab').on('change', function () {
        getSettings().showFab = this.checked;
        saveSettingsDebounced();
        updateFabBadge();
    });
    $('#gp-set-inject').on('change', function () {
        getSettings().injectPrompt = this.checked;
        saveSettingsDebounced();
        updatePhoneInjection();
    });

    // Era preset — reshapes the phone to a Y2K time period (or back to Modern).
    // Nothing is deleted; apps hidden by an era come back when the era allows them.
    // On first switch to a Y2K era we offer the matching phone shell as the default
    // skin, but only once per era so we don't nag if the user picked something else.
    const updateEraHint = () => {
        const era = getEra();
        const hint = document.getElementById('gp-era-hint');
        if (!hint) return;
        if (era.id === 'modern') {
            hint.textContent = 'All apps visible. The AI\'s texting voice is default.';
        } else {
            const skinName = { flip: 'Flip Phone', sidekick: 'Sidekick', bbry: 'BlackBerry' }[era.defaultSkin] || '';
            hint.textContent = `${era.name} · ${era.range}. Matching shell: ${skinName}. Change the shell in the Appearance app anytime.`;
        }
    };
    updateEraHint();
    $('#gp-set-stricte').on('change', function () {
        getSettings().strictEra = this.checked;
        saveSettingsDebounced();
        try { if (isPhoneOpen()) render(); } catch (e) { /* ignore */ }
    });
    // Prompt overrides — fill the textareas with the current values and save on blur
    $('#gp-set-voiceover').val(getSettings().textingVoiceOverride || '');
    $('#gp-set-extraprompt').val(getSettings().extraPrompt || '');
    $('#gp-set-voiceover').on('change', function () {
        getSettings().textingVoiceOverride = String(this.value || '');
        saveSettingsDebounced();
        updatePhoneInjection();
    });
    $('#gp-set-extraprompt').on('change', function () {
        getSettings().extraPrompt = String(this.value || '');
        saveSettingsDebounced();
        updatePhoneInjection();
    });
    $('#gp-prompts-reset').on('click', function () {
        if (!confirm('Clear both prompt overrides and go back to the extension defaults?')) return;
        getSettings().textingVoiceOverride = '';
        getSettings().extraPrompt = '';
        $('#gp-set-voiceover').val('');
        $('#gp-set-extraprompt').val('');
        saveSettingsDebounced();
        updatePhoneInjection();
    });
    $('#gp-set-era').on('change', function () {
        const st = getSettings();
        const prev = st.era || 'modern';
        const next = this.value;
        if (next === prev) return;
        st.era = next;
        saveSettingsDebounced();
        updateEraHint();
        const era = ERAS[next];
        // Offer to switch to the era's matching phone shell on first switch into
        // that era, unless the user already has that shell or already said no.
        if (era && era.defaultSkin && st.skin !== era.defaultSkin && st.eraSkinSuggested !== next) {
            st.eraSkinSuggested = next;
            const skinName = { flip: 'Flip Phone', sidekick: 'Sidekick', bbry: 'BlackBerry' }[era.defaultSkin] || era.defaultSkin;
            if (confirm(`${era.name} usually goes with the ${skinName} shell. Switch to it now? You can always change it later in Appearance.`)) {
                st.skin = era.defaultSkin;
            }
            saveSettingsDebounced();
        }
        try { applySkin(); } catch (e) { /* ignore */ }
        try { if (isPhoneOpen()) render(); } catch (e) { /* ignore */ }
        try { updatePhoneInjection(); } catch (e) { /* ignore */ }
    });
    $('#gp-set-depth').on('change', function () {
        const value = Math.max(0, Math.min(100, parseInt(this.value) || 0));
        this.value = value;
        getSettings().injectDepth = value;
        saveSettingsDebounced();
        updatePhoneInjection();
    });
    $('#gp-set-scam').on('change', function () {
        getSettings().scamEnabled = this.checked;
        saveSettingsDebounced();
    });
    $('#gp-set-hide').on('change', function () {
        getSettings().hideSmsInChat = this.checked;
        saveSettingsDebounced();
        applyChatHiding();
    });
    $('#gp-set-confirmprofile').on('change', function () {
        getSettings().confirmAutoProfile = this.checked;
        saveSettingsDebounced();
    });
    $('#gp-set-ofenabled').on('change', function () {
        getSettings().ofEnabled = this.checked;
        saveSettingsDebounced();
        updatePhoneInjection();
        if (isPhoneOpen()) render();
    });
    $('#gp-set-workenabled').on('change', function () {
        getSettings().workEnabled = this.checked;
        saveSettingsDebounced();
        updatePhoneInjection();
        if (isPhoneOpen()) render();
    });
    $('#gp-set-groupambient').on('change', function () {
        getSettings().groupAmbient = this.checked;
        saveSettingsDebounced();
        updatePhoneInjection();
    });
    // Ник юзера хранится per-chat (в метаданных) — подставляем при открытии панели
    try { $('#gp-set-handle').val(getUserHandle().replace(/^@/, '')); } catch (e) { /* чат ещё не загружен */ }
    $('#gp-set-handle').on('change', function () {
        setUserHandle(this.value);
        updatePhoneInjection();
    });
    $('#gp-set-maxtokens').on('change', function () {
        getSettings().socialMaxTokens = Math.max(0, Math.min(32000, parseInt(this.value) || 0));
        saveSettingsDebounced();
    });
    $('#gp-set-imgmodel').on('change', function () {
        const st = getSettings();
        st.imageGenModel = this.value.trim();
        // Запоминаем, какая модель стояла в расширении: сменит её там —
        // телефон перестанет держаться за выбранную здесь
        st.imageGenModelBase = st.imageGenModel ? (currentExtModel() || '') : '';
        saveSettingsDebounced();
        resetImageExtCache();
    });
    $('#gp-set-imgapitype').on('change', function () {
        getSettings().imageApiType = this.value;
        saveSettingsDebounced();
        resetImageExtCache();
    });
    $('#gp-set-imgendpoint').on('change', function () {
        getSettings().imageApiEndpoint = this.value.trim();
        saveSettingsDebounced();
        resetImageExtCache();
    });
    $('#gp-set-imgkey').on('change', function () {
        getSettings().imageApiKey = this.value.trim();
        saveSettingsDebounced();
        resetImageExtCache();
    });
    // Список моделей — из автоопределённого картинко-расширения
    $('#gp-imgmodel-refresh').on('click', async function () {
        const btn = $(this);
        btn.find('i').addClass('fa-spin');
        try {
            const mod = await import('./social.js');
            const models = await mod.fetchImageModels();
            $('#gp-imgmodels').html(models.map(m => `<option value="${$('<i>').text(m).html()}">`).join(''));
            toast(`Моделей: ${models.length} — открой поле, появится список`, 'fa-check');
        } catch (e) {
            console.warn('[GlassPhone] fetch models failed:', e);
            toast(`Не удалось: ${String(e?.message || e).slice(0, 50)}`, 'fa-circle-exclamation');
        } finally {
            btn.find('i').removeClass('fa-spin');
        }
    });
    $('#gp-set-square').on('change', function () {
        getSettings().imageGenSquare = this.checked;
        saveSettingsDebounced();
    });
    $('#gp-set-tagmode').on('change', function () {
        getSettings().imgTagMode = this.checked;
        saveSettingsDebounced();
    });
    // Промпты сохраняются сами, как только уходит фокус: «Применить» легко
    // не заметить, и генерация уходила со старым текстом
    const saveImgPrompts = () => {
        getSettings().imgPromptIg = $('#gp-set-imgprompt-ig').val() || '';
        getSettings().imgPromptOf = $('#gp-set-imgprompt-of').val() || '';
        getSettings().imgPromptTwWatch = $('#gp-set-imgprompt-twwatch').val() || '';
        getSettings().imgPromptTwMy = $('#gp-set-imgprompt-twmy').val() || '';
        saveSettingsDebounced();
    };
    $('#gp-set-imgprompt-ig, #gp-set-imgprompt-of, #gp-set-imgprompt-twwatch, #gp-set-imgprompt-twmy')
        .on('change blur', saveImgPrompts);
    $('#gp-imgprompt-apply').on('click', function () {
        saveImgPrompts();
        toast('Промпты картинок сохранены', 'fa-check');
    });
    $('#gp-set-safearea').on('change', function () {
        getSettings().forceSafeArea = this.checked;
        saveSettingsDebounced();
        document.body.classList.toggle('gp-native-shell', this.checked);
    });
    $('#gp-set-anon').on('change', function () {
        getSettings().anonChannel = this.checked;
        saveSettingsDebounced();
        updatePhoneInjection();
    });
    $('#gp-set-anonprice').on('change', function () {
        getSettings().anonRevealPrice = Math.max(0, Math.round(Number(this.value) || 0)) || 2500;
        saveSettingsDebounced();
    });
    $('#gp-set-sociallog').on('change', function () {
        getSettings().socialLogToChat = this.checked;
        saveSettingsDebounced();
    });
    $('#gp-set-compact').on('change', function () {
        getSettings().compactRules = this.checked;
        saveSettingsDebounced();
        updatePhoneInjection();
    });
    // Отчёт: последние запросы/действия телефона (когда в консоли пусто)
    $('#gp-show-report').on('click', function () {
        const box = document.getElementById('gp-report-box');
        if (!box) return;
        if (!box.hidden) { box.hidden = true; return; }
        box.textContent = buildReport(14);
        box.hidden = false;
        try {
            navigator.clipboard?.writeText(box.textContent);
            toast('Отчёт скопирован в буфер', 'fa-clipboard-check');
        } catch (e) { /* без буфера — просто показываем */ }
    });
    // Чистка данных телефона В ЭТОМ ЧАТЕ: контакты, переписки, соцсети, банк,
    // магазин, дискорд, заметки. Настройки расширения не трогаем.
    $('#gp-wipe-chat').on('click', async function () {
        if (!confirm('Erase ALL phone data in THIS chat?\n\nThis deletes contacts, conversations, posts, bank, orders, Discord and notes. The extension settings stay.\n\nThis cannot be undone.')) return;
        // Контакты и переписки строятся ИЗ ЧАТА: не убрав теги и строки
        // журнала из истории, телефон восстановит их при первом же скане
        const alsoChat = confirm('Also remove the traces from the chat history itself?\n\nThis deletes the service lines ("World event") and the hidden phone tags from messages. Without it, contacts and conversations come back on the next scan.\n\nThe roleplay messages themselves are not affected.');
        factoryReset({ settings: false, chatData: true });
        let note = '';
        if (alsoChat) {
            const { removed, cleaned } = await wipePhoneTraces();
            note = ` · history: -${removed}, ${cleaned} edits`;
        }
        resetIncomingCounters();
        updatePhoneInjection();
        updateFabBadge();
        applyChatHiding();
        if (isPhoneOpen()) render();
        toast(`Данные телефона в этом чате стёрты${note}`, 'fa-broom');
    });

    // Полный сброс: настройки + данные текущего чата
    $('#gp-factory-reset').on('click', async function () {
        if (!confirm('Reset EVERYTHING to factory state?\n\nThis wipes the extension settings (theme, prompts, profiles) AND the phone data in this chat.\n\nData in other chats stays. Clear it there with the same button.')) return;
        if (!confirm('Are you sure? This cannot be undone.')) return;
        const alsoChat = confirm('Also remove the traces from the chat history itself?\n\nThis deletes the service lines ("World event") and the hidden phone tags from messages. Without it, contacts and conversations come back on the next scan.\n\nThe roleplay messages themselves are not affected.');
        factoryReset({ settings: true, chatData: true });
        if (alsoChat) await wipePhoneTraces();
        saveSettingsDebounced();
        resetIncomingCounters();
        applySkin();
        applyWallpaper();
        updatePhoneInjection();
        updateFabBadge();
        if (isPhoneOpen()) closePhone();
        applyChatHiding();
        toast('Сброшено к заводским настройкам', 'fa-broom');
        // Панель настроек построена из прежних значений — перечитываем
        $('#gp-settings-drawer').remove();
        setupSettingsPanel();
    });

    $('#gp-report-box').on('dblclick', function () {
        clearLog();
        this.textContent = buildReport(14);
    });
    $('#gp-reset-fab').on('click', function () {
        getSettings().fabPos = null;
        saveSettingsDebounced();
        const fab = document.getElementById('gp-fab');
        if (fab) {
            const vw = window.innerWidth, vh = window.innerHeight;
            fab.style.left = `${vw - 48 - 16}px`;
            fab.style.top = `${Math.round(vh * 0.55)}px`;
            fab.style.right = 'auto';
            fab.style.bottom = 'auto';
        }
        toast('Кнопка возвращена на место', 'fa-mobile-screen-button');
    });

    // Профиль подключения для соцсетей (из Connection Manager)
    const fillProfiles = () => {
        const sel = document.getElementById('gp-set-profile');
        if (!sel) return;
        const cur = getSettings().socialProfileId || '';
        let profiles = [];
        try {
            profiles = SillyTavern.getContext()?.extensionSettings?.connectionManager?.profiles || [];
        } catch (e) { /* ignore */ }
        sel.innerHTML = `<option value="">Текущий API (изолированно, без пресета)</option>`
            + profiles.map(p => `<option value="${p.id}" ${p.id === cur ? 'selected' : ''}>${$('<i>').text(p.name || p.id).html()}</option>`).join('');
        const alive = profiles.some(p => p.id === cur);
        sel.value = alive ? cur : '';
        // Профиль удалили или переименовали в Connection Manager: список
        // показывал «Текущий API», а в настройках лежал мёртвый id — и каждая
        // генерация падала с «профиль не найден». Сбрасываем по-настоящему.
        if (cur && !alive) {
            getSettings().socialProfileId = '';
            saveSettingsDebounced();
        }
    };
    fillProfiles();
    // Photo captioning profile (a vision model that only describes photos)
    const fillCapProfiles = () => {
        const sel = document.getElementById('gp-set-capprofile');
        if (!sel) return;
        const cur = getSettings().captionProfileId || '';
        let profiles = [];
        try {
            profiles = SillyTavern.getContext()?.extensionSettings?.connectionManager?.profiles || [];
        } catch (e) { /* ignore */ }
        sel.innerHTML = `<option value="">Same as socials</option>`
            + profiles.map(p => `<option value="${p.id}" ${p.id === cur ? 'selected' : ''}>${$('<i>').text(p.name || p.id).html()}</option>`).join('');
        const alive = profiles.some(p => p.id === cur);
        sel.value = alive ? cur : '';
        if (cur && !alive) {
            getSettings().captionProfileId = '';
            saveSettingsDebounced();
        }
    };
    fillCapProfiles();
    $('#gp-set-capprofile').on('mousedown', fillCapProfiles);
    $('#gp-set-capprofile').on('change', function () {
        getSettings().captionProfileId = this.value;
        saveSettingsDebounced();
    });
    $('#gp-cap-test').on('click', async function () {
        const btn = $(this);
        btn.find('i').removeClass('fa-image').addClass('fa-spinner fa-spin');
        try {
            const mod = await import('./social.js');
            const out = await mod.testCaptioning();
            toast(`Captioning OK: "${out}"`, 'fa-check');
        } catch (e) {
            console.error('[GlassPhone] captioning test:', e);
            toast(`Captioning failed: ${String(e?.message || e).slice(0, 160)}`, 'fa-circle-exclamation');
        } finally {
            btn.find('i').removeClass('fa-spinner fa-spin').addClass('fa-image');
        }
    });
    // Photo problems found while generating (main model cannot see images, empty reply...)
    if (!window._gpCapIssueBound) {
        window._gpCapIssueBound = true;
        window.addEventListener('gp-caption-issue', (ev) => {
            try { toast(String(ev?.detail || 'Could not read the photo'), 'fa-image'); } catch (e) { /* ignore */ }
        });
    }
    // Профили могли добавиться позже — обновляем список при открытии выпадашки
    $('#gp-set-profile').on('mousedown', fillProfiles);
    $('#gp-set-profile').on('change', function () {
        getSettings().socialProfileId = this.value;
        saveSettingsDebounced();
    });
    $('#gp-set-ctxmode').on('change', function () {
        getSettings().socialContextMode = this.value;
        saveSettingsDebounced();
    });
    $('#gp-set-prefill').on('change', function () {
        getSettings().usePrefill = this.checked;
        saveSettingsDebounced();
    });
    $('#gp-set-figspaces').on('change', function () {
        getSettings().useFigureSpaces = this.checked;
        saveSettingsDebounced();
    });
    // Проверка профиля подключения — показывает РЕАЛЬНУЮ ошибку (а не «API request failed»)
    $('#gp-profile-test').on('click', async function () {
        const btn = $(this);
        btn.find('i').removeClass('fa-plug-circle-check').addClass('fa-spinner fa-spin');
        try {
            const mod = await import('./social.js');
            const out = await mod.testSocialProfile();
            toast(`Профиль ОК: «${out}»`, 'fa-check');
        } catch (e) {
            const msg = String(e?.message || e).slice(0, 140);
            console.error('[GlassPhone] profile check:', e);
            toast(`Профиль не отвечает: ${msg}`, 'fa-circle-exclamation');
        } finally {
            btn.find('i').removeClass('fa-spinner fa-spin').addClass('fa-plug-circle-check');
        }
    });

    // Обои и свой CSS переехали в приложение «Оформление» внутри телефона
    // (дублирование в панели расширения убрано по просьбе юзера)
}

jQuery(async () => {
    try {
        getSettings();
        setupSettingsPanel();
        initUI();
        updatePhoneInjection();
        // Первичный замер входящих без тостов
        setTimeout(() => resetIncomingCounters(), 800);

        // ── Новые сообщения: пересчёт тредов, тосты, бейдж, обновление инжекции ──
        const onNewMessage = () => {
            if (!getSettings().isEnabled) return;
            // Модель могла скопировать формат журнальной строки себе в пост —
            // убираем, пока телефон не спрятал весь ответ
            try { stripFakeJournal(); } catch (e) { /* ignore */ }
            checkNewIncoming();
            // Персонаж запостил из ролевой (теги tel:tweet / tel:insta) → в ленты + тост
            try {
                const { tweets, posts } = harvestSocialTags();
                if (tweets > 0) toast(`New tweet in the feed`, 'fa-x-twitter');
                if (posts > 0) toast(`New Instagram post`, 'fa-instagram');
            } catch (e) { /* ignore */ }
            // Транзакции из ролевой (tel:bank) → баланс + тост
            try {
                const n = harvestBankTags();
                if (n > 0) toast(`Bank: ${n} transaction${n === 1 ? '' : 's'} from the roleplay`, 'fa-building-columns');
            } catch (e) { /* ignore */ }
            // Shifts and tasks played out in the roleplay (Work app)
            try {
                const n = harvestWorkTags();
                if (n > 0) toast(`Work: ${n} counted`, 'fa-briefcase');
            } catch (e) { /* ignore */ }
            // Посты, которые ролевая опубликовала в каналах
            try {
                const { n, names } = harvestChannelTags();
                if (n > 0) toast(`Channels: ${names.slice(0, 2).join(', ')}${names.length > 2 ? '…' : ''} · ${n} new post${n === 1 ? '' : 's'}`, 'fa-tower-broadcast');
            } catch (e) { /* ignore */ }
            // Анонимки из ролевой: сплетни и вопросы к ней через @
            try {
                const n = harvestAnonTags();
                if (n > 0) toast(`${ANON_NAME}: ${n} new post${n === 1 ? '' : 's'}`, 'fa-user-secret');
            } catch (e) { /* ignore */ }
            // Её саму пробили — это надо сказать громко
            try {
                for (const b of harvestAnonBust()) {
                    toast(`${b.who} found out the anonymous post was yours`, 'fa-user-secret');
                }
            } catch (e) { /* ignore */ }
            // Планы и даты, о которых договорились в сцене
            try {
                const n = harvestPlanTags();
                if (n > 0) toast(`Added to the calendar: ${n}`, 'fa-calendar-check');
            } catch (e) { /* ignore */ }
            notifyBankReminders();
            notifyDeliveries();   // курьер выехал / заказ приехал
            // Мошенники: редкий скам-смс (сам себя гейтит кулдауном и шансом)
            maybeScamSms().then(sms => { if (sms) deliverScamSms(sms); }).catch(() => {});
            updatePhoneInjection();
            applyChatHiding();
            setTimeout(applyChatHiding, 350); // второй проход — переживает ре-рендер ST
            if (isPhoneOpen()) render();
        };
        eventSource.on(event_types.MESSAGE_RECEIVED, onNewMessage);
        if (event_types.GENERATION_ENDED) {
            eventSource.on(event_types.GENERATION_ENDED, onNewMessage);
        }
        eventSource.on(event_types.MESSAGE_SENT, () => {
            if (!getSettings().isEnabled) return;
            updatePhoneInjection();
            applyChatHiding();
            if (isPhoneOpen()) render();
        });
        if (event_types.USER_MESSAGE_RENDERED) {
            eventSource.on(event_types.USER_MESSAGE_RENDERED, () => applyChatHiding());
        }
        if (event_types.CHARACTER_MESSAGE_RENDERED) {
            eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, () => applyChatHiding());
        }

        // ── Правки истории: телефон просто пересобирается из чата ──
        const onEdit = () => {
            if (!getSettings().isEnabled) return;
            invalidateChatCache();
            // Свайп уносит вариант ответа вместе с его деньгами: пересверяемся
            // сразу, иначе баланс держал бы списание до следующего сообщения
            try { harvestBankTags(); } catch (e) { /* ignore */ }
            checkNewIncoming({ silent: true });
            applyChatHiding();
        };
        if (event_types.MESSAGE_DELETED) eventSource.on(event_types.MESSAGE_DELETED, onEdit);
        if (event_types.MESSAGE_EDITED) eventSource.on(event_types.MESSAGE_EDITED, onEdit);
        if (event_types.MESSAGE_UPDATED) eventSource.on(event_types.MESSAGE_UPDATED, onEdit);
        if (event_types.MESSAGE_SWIPED) eventSource.on(event_types.MESSAGE_SWIPED, onEdit);

        // ── Смена чата: новый источник правды, счётчики с нуля ──
        if (event_types.CHAT_CHANGED) {
            eventSource.on(event_types.CHAT_CHANGED, () => {
                invalidateChatCache();
                setTimeout(() => {
                    invalidateChatCache();
                    resetIncomingCounters();
                    try { harvestSocialTags(); } catch (e) { /* ignore */ }
                    try { harvestBankTags(); } catch (e) { /* ignore */ }
                    updateFabBadge();
                    updatePhoneInjection();
                    applyChatHiding();
                    // Ник юзера per-chat — обновляем поле в настройках
                    try { $('#gp-set-handle').val(getUserHandle().replace(/^@/, '')); } catch (e) { /* ignore */ }
                    if (isPhoneOpen()) render();
                }, 150);
            });
        }

        // ── MutationObserver: ST пересобирает .mes при рендере/скролле — прячем заново.
        // Наблюдаем ТОЛЬКО childList (не attributes), чтобы не зациклиться на своём же classList.
        try {
            const chatEl = document.getElementById('chat');
            if (chatEl) {
                let pending = false;
                const observer = new MutationObserver(() => {
                    if (pending) return;
                    pending = true;
                    requestAnimationFrame(() => {
                        pending = false;
                        applyChatHiding();
                    });
                });
                observer.observe(chatEl, { childList: true, subtree: false });
            }
        } catch (e) {
            console.warn('[GlassPhone] hide-observer failed:', e);
        }

        // Первичное скрытие при загрузке
        setTimeout(applyChatHiding, 600);

        // Версия — в консоль и в панель настроек (сверка ПК ↔ айфон против стейл-синка)
        try { document.getElementById('gp-version-label').textContent = `Версия: ${GP_VERSION}`; } catch (e) { /* ignore */ }
    } catch (e) {
        console.error('[GlassPhone] FATAL:', e);
    }
});
