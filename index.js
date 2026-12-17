import { defaultWriterInstruction, mountComposer } from './composer.js';
import { mountDateTime } from './datetime.js';
import { mountScenarios } from './scenarios.js';
import { directions, intensity, pastDecisions, planEvent, runningStories, sceneStalled, storyBeat, variations } from './story.js';

const key = 'plot_nudge';
const ctx = () => SillyTavern.getContext();
const modes = {
    random: ['🎲', 'Случайно', 'Любой из трёх типов события'],
    event: ['✦', 'Событие', 'Оживить текущую сцену', [
        'Введи небольшое внешнее событие, которое прерывает рутину и даёт повод действовать.',
        'Пусть персонаж заметит неожиданную деталь в окружении, на которую можно отреагировать прямо сейчас.',
        'Введи уместное сообщение, визит или просьбу от уже знакомого персонажа.',
    ]],
    plot: ['↗', 'Развитие сюжета', 'Сдвинуть зависшую линию', [
        'Продвинь начатую сюжетную линию конкретным действием и покажи его первое последствие.',
        'Верни ранее посеянную деталь и преврати её в зацепку для следующего шага.',
        'Раскрой новую информацию по открытому вопросу и покажи, как она меняет ближайший план персонажа.',
    ]],
    chaos: ['⚡', 'Хаос', 'Подкинуть неожиданный поворот', [
        'Сорви ближайший план внезапным осложнением с правдоподобной для этой истории причиной.',
        'Пусть два известных обстоятельства неожиданно столкнутся и создадут проблему прямо в кадре.',
        'Покажи неожиданное последствие недавнего решения, которое резко меняет ход сцены.',
    ]],
    time: ['◷', 'Таймскип', 'Начать сцену позже'],
    custom: ['✎', 'Свой пинок', 'Задать направление вручную'],
    butterfly: ['', 'Бабочка', 'Вернуть последствия старого решения'],
    mine: ['', 'Медленная мина', 'Посеять намёк и отложить развязку'],
    behind: ['', 'За кадром', 'Узнать о чужих решениях по их последствиям'],
    pov: ['', 'Смена POV', 'Показать параллельную сцену глазами другого персонажа'],
};
let dialog;
let composer;
let dateTime;
let writerEntry;
let pending;
let active = false;
let appliedToReply;
let starting = false;
let turns = 0;
let userTurn = false;
let lastCue;
let status = '';
let planning;
let reroll;
let groupReroll;
let lastOpening;
let rescueSuggested = false;

function settings() {
    const config = ctx().extensionSettings[key] ??= { enabled: true, auto: false, interval: 5, mode: 'random' };
    config.quickButtons ??= false;
    config.writerInWand ??= false;
    config.writerCustomPrompt ??= false;
    config.writerInstruction ??= defaultWriterInstruction;
    config.writerStyle ??= true;
    config.writerThree ??= false;
    config.strength ??= 3;
    config.duration ??= 15;
    config.direction ??= 'vary';
    config.rescue ??= false;
    config.scenarios ??= [];
    if (!Object.hasOwn(modes, config.mode)) config.mode = 'random';
    return config;
}

function pick(items) {
    return items[Math.floor(Math.random() * items.length)];
}

function nudge(mode, time = '', detail = '', pov = '') {
    const kind = mode === 'random' ? pick(['event', 'plot', 'chaos']) : mode;
    const cue = modes[kind][3] && pick(modes[kind][3].filter(text => text !== lastCue));
    return {
        kind, cue,
        text: [
            'Режиссёрская заметка к следующему посту ролевой игры.',
            `Масштаб изменения: ${intensity[settings().strength - 1]}.`,
            time && `Перенеси действие вперёд на указанный срок: ${time}. Открой пост уже в новой сцене, обозначь прошедшее время и сохрани последствия предыдущих событий.`,
            cue,
            kind === 'butterfly' && pastDecisions(ctx().chat),
            kind === 'pov' && `Смени POV на один пост. Покажи, что в это время происходит с ${pov}, только через восприятие этого персонажа. Не передавай полученное знание отсутствующим героям.`,
            detail && `Пожелание к сцене: ${detail}`,
            'Покажи изменение в самом посте и продолжай на языке и в стиле чата. Сохрани характер персонажей и установленные факты. Оставь действия, реплики и мысли персонажа пользователя за пользователем. Не цитируй и не обсуждай эту заметку.',
        ].filter(Boolean).join('\n'),
    };
}

function inject(text) {
    // SillyTavern IN_CHAT, depth 0, no World Info scan, SYSTEM role.
    ctx().setExtensionPrompt(key, text, 1, 0, false, 0);
}

function clear() {
    if (active) inject('');
    active = false;
    userTurn = false;
}

function showStories() {
    const list = dialog.querySelector('[data-stories]');
    list.replaceChildren();
    for (const { seed, elapsed, message } of runningStories(ctx().chat)) {
        const row = document.createElement('div');
        row.className = 'pn-story';
        const label = document.createElement('span');
        label.textContent = `${modes[seed.kind][1]} · осталось ответов: ${seed.duration - elapsed}`;
        const cancel = document.createElement('button');
        cancel.textContent = 'Остановить';
        cancel.onclick = async () => {
            if (!ctx().chat.includes(message)) return;
            seed.cancelled = true;
            showStories();
            await ctx().saveChat();
        };
        row.append(label, cancel);
        if (seed.kind === 'behind' && !seed.hidden) {
            const details = document.createElement('details');
            details.innerHTML = '<summary>Подсмотреть план</summary>';
            details.append(document.createTextNode(seed.plan));
            row.append(details);
        }
        list.append(row);
    }
}

globalThis.plotNudgeIntercept = async function (_chat, _size, _abort, type) {
    if (!settings().enabled || active) return;
    const context = ctx();
    const previous = type === 'normal' && groupReroll?.active
        ? groupReroll.replies.find(reply => reply.original_avatar
            ? reply.original_avatar === context.characters[context.characterId]?.avatar
            : reply.name === context.name2)
        : undefined;
    if (type === 'swipe' || type === 'regenerate' || previous) {
        const message = type === 'swipe' ? context.chat.at(-1) : previous ?? reroll;
        if (!message || message.is_user || message.is_system) return;
        const base = typeof message.plot_nudge === 'string' ? message.plot_nudge : '';
        const alternate = variations(message, settings().direction, lastOpening);
        const text = [base, alternate.text].filter(Boolean).join('\n');
        if (text) {
            inject(text);
            active = true;
            lastOpening = alternate.opening;
            update(alternate.text ? 'Запрошен новый ход сцены.' : 'Повторён пинок для этого поста.');
        }
        if (type !== 'swipe' && (base || message.plot_nudge_story)) {
            appliedToReply = { chatId: context.getCurrentChatId(), messageId: context.chat.length,
                text: base, seed: message.plot_nudge_story };
        }
        return;
    }
    if (!['normal', 'group_chat'].includes(type)) return;
    const chatId = context.getCurrentChatId();
    const queued = pending?.chatId === chatId ? pending : undefined;
    const auto = userTurn && settings().auto && turns >= settings().interval;
    userTurn = false;
    const action = queued?.action ?? (auto ? nudge('random') : null);
    const beats = runningStories(context.chat).map(({ seed, elapsed }) => storyBeat(seed, elapsed + 1));
    const text = [action?.text, ...beats].filter(Boolean).join('\n');
    if (!text) return;
    inject(text);
    active = true;
    appliedToReply = { chatId, messageId: context.chat.length, text, seed: action?.seed };
    if (!action) return;
    lastCue = action.cue;
    pending = undefined;
    turns = 0;
    update(action.hidden ? 'Применён скрытый пинок.' : `Применён пинок · ${modes[action.kind][1]}`);
    if (starting && dialog?.open) dialog.close();
};

const field = name => dialog.querySelector(`[name="${name}"]`);
function update(message = status) {
    status = message;
    if (!dialog) return;
    const config = settings();
    dialog.querySelector('fieldset').disabled = !config.enabled;
    field('enabled').checked = config.enabled;
    field('quickButtons').checked = config.quickButtons;
    field('writerInWand').checked = config.writerInWand;
    field('writerCustomPrompt').checked = config.writerCustomPrompt;
    field('writerStyle').checked = config.writerStyle;
    field('writerThree').checked = config.writerThree;
    field('strength').value = config.strength;
    field('duration').value = config.duration;
    field('direction').value = config.direction;
    field('rescue').checked = config.rescue;
    dialog.querySelector('[data-intensity]').textContent = intensity[config.strength - 1];
    dialog.querySelector('[data-duration]').hidden = config.mode !== 'mine';
    dialog.querySelector('[data-pov]').hidden = config.mode !== 'pov';
    dialog.querySelector('[data-hint]').textContent = modes[config.mode][2];
    dialog.querySelector('[data-rescue]').hidden = !config.rescue || !rescueSuggested;
    dialog.querySelector('[data-cost]').hidden = !field('hiddenPlan').checked && !['mine', 'behind'].includes(config.mode);
    dialog.querySelector('[data-writer-instruction]').hidden = !config.writerCustomPrompt;
    if (composer) composer.hidden = !config.quickButtons;
    writerEntry.hidden = !config.writerInWand || !composer;
    field('auto').checked = config.auto;
    field('interval').disabled = !config.auto;
    field('interval').value = config.interval;
    (dialog.querySelector(`[name="mode"][value="${config.mode}"]`) ?? dialog.querySelector('[name="mode"][value="random"]')).checked = true;
    dialog.querySelector('[data-time]').hidden = config.mode === 'custom';
    dialog.querySelector('[data-cancel]').hidden = !pending;
    dialog.querySelector('[data-now]').disabled = !config.enabled || starting || !!planning;
    dialog.querySelector('[data-next]').disabled = !config.enabled || starting || !!planning;
    dialog.querySelector('[data-status]').textContent = !config.enabled ? 'Пинки выключены'
        : pending ? `В очереди · ${pending.action.hidden ? 'Скрытый пинок' : modes[pending.action.kind][1]}${status ? ' · ' + status : ''}` : status;
}

function reset() {
    clear();
    appliedToReply = undefined;
    pending = undefined;
    turns = 0;
    lastCue = undefined;
    reroll = undefined;
    groupReroll = undefined;
    planning = undefined;
    rescueSuggested = false;
    lastOpening = undefined;
    if (dialog) {
        field('time').value = '';
        field('detail').value = '';
        field('pov').value = '';
        field('hiddenPlan').checked = false;
        showStories();
    }
    update('');
}

async function apply(now) {
    const config = settings();
    if (!config.enabled || starting || planning) return;
    const chatId = ctx().getCurrentChatId();
    if (chatId == null || chatId === '') return update('Сначала открой чат с персонажем.');
    const time = config.mode === 'custom' ? '' : field('time').value.trim();
    const detail = field('detail').value.trim();
    const pov = field('pov').value.trim();
    if (config.mode === 'pov' && !pov) {
        field('pov').focus();
        return update('Укажи, чьими глазами показать сцену.');
    }
    if (config.mode === 'time' && !time) {
        field('time').focus();
        return update('Укажи, сколько времени должно пройти.');
    }
    if (config.mode === 'custom' && !detail) {
        field('detail').focus();
        return update('Напиши, что должно случиться.');
    }
    const hidden = field('hiddenPlan').checked;
    const staged = ['mine', 'behind'].includes(config.mode);
    if ((now || staged || hidden) && (active || document.querySelector('#mes_stop')?.getClientRects().length)) {
        return update('Дождись конца текущего ответа.');
    }
    if (now && document.querySelector('#send_textarea')?.value.trim()) {
        return update('Есть черновик. Выбери «На следующий ответ» и отправь свою реплику.');
    }

    const action = nudge(config.mode, time, detail, pov);
    action.hidden = hidden;
    const request = { chatId, action };
    if (hidden || staged) {
        const duration = action.kind === 'mine' ? config.duration : 4;
        planning = request;
        update('Готовлю событие…');
        try {
            const plan = await planEvent(ctx(), action.kind, action.text);
            if (planning !== request || chatId !== ctx().getCurrentChatId()) return;
            if (staged) {
                action.seed = { kind: action.kind, duration, plan, hidden };
                action.text = [time && `Перенеси сцену вперёд на срок: ${time}.`, storyBeat(action.seed, 0)].filter(Boolean).join('\n');
            } else {
                action.text += '\nВоплоти этот закрытый план без комментариев: ' + plan;
            }
        } catch {
            if (planning === request) update('Не удалось подготовить событие. Проверь подключение и повтори.');
            return;
        } finally {
            if (planning === request) {
                planning = undefined;
                update();
            }
        }
    }
    pending = request;
    field('hiddenPlan').checked = false;
    rescueSuggested = false;
    update('');
    if (!now) return;
    if (document.querySelector('#send_textarea')?.value.trim() || document.querySelector('#mes_stop')?.getClientRects().length) {
        return update('Пинок сохранён на следующий ответ.');
    }

    starting = true;
    update();
    try {
        // Let Tavern select the current character or run the normal group round.
        await ctx().executeSlashCommandsWithOptions('/trigger await=true');
        if (pending === request) update('Ответ не запустился.');
    } catch (error) {
        console.error('[Сюжетный пинок]', error);
        update('Не удалось запустить ответ.');
    } finally {
        starting = false;
        update();
    }
}

function mount() {
    const menu = document.querySelector('#extensionsMenu');
    if (!menu || dialog) return;
    const entry = document.createElement('div');
    entry.className = 'extension_container';
    entry.innerHTML = '<div class="list-group-item flex-container flexGap5 interactable" role="button" tabindex="0"><i class="fa-solid fa-dice-d20 fa-fw" aria-hidden="true"></i><span>Сюжетный пинок</span></div>';
    menu.append(entry);
    writerEntry = document.createElement('div');
    writerEntry.id = 'plot-nudge-writer-entry';
    writerEntry.className = 'extension_container';
    writerEntry.innerHTML = '<div class="list-group-item flex-container flexGap5 interactable" role="button" tabindex="0"><i class="fa-solid fa-feather-pointed fa-fw" aria-hidden="true"></i><span>Написать за меня</span></div>';
    menu.append(writerEntry);
    composer = mountComposer(ctx, settings, writerEntry.firstElementChild, () => open('datetime'));
    writerEntry.hidden = !settings().writerInWand || !composer;

    dialog = document.createElement('dialog');
    dialog.id = 'plot-nudge';
    dialog.setAttribute('aria-labelledby', 'plot-nudge-title');
    dialog.innerHTML = `
        <header><h2 id="plot-nudge-title">Сюжетный пинок</h2><button data-close aria-label="Закрыть">×</button></header>
        <nav class="pn-tabs" aria-label="Настройки расширения">
            <button type="button" data-tab="nudge" aria-pressed="true">Пинки</button>
            <button type="button" data-tab="swipes" aria-pressed="false">Свайпы</button>
            <button type="button" data-tab="writer" aria-pressed="false">Перо</button>
            <button type="button" data-tab="datetime" aria-pressed="false">Дата и время<span class="pn-tab-dot" data-dt-dot hidden></span></button>
        </nav>
        <section data-panel="nudge" aria-label="Пинки">
        <label class="pn-toggle">Включить пинки <input type="checkbox" name="enabled" role="switch"></label>
        <fieldset>
            <legend>Что произойдёт?</legend>
            <button data-rescue hidden>Сцена повторяется · вернуть старую зацепку</button>
            <div class="pn-modes">${Object.entries(modes).map(([id, [, title, description]]) => `
                <label class="pn-mode" title="${description}">
                    <input type="radio" name="mode" value="${id}"><span>${title}</span>
                </label>`).join('')}</div>
            <small data-hint></small>
            <label class="pn-field">Градус хаоса
                <input type="range" min="1" max="5" step="1" name="strength">
                <small data-intensity></small>
            </label>
            <label class="pn-field" data-pov>Чья точка зрения?<input type="text" name="pov" placeholder="Например, Эвелин"></label>
            <label class="pn-inline" data-duration>Развязка через <input type="number" name="duration" min="10" max="30"> ответов</label>
            <label class="pn-field" data-time>Таймскип <input type="text" name="time" maxlength="120" placeholder="Например, три часа или до утра"></label>
            <label class="pn-field">Пожелание к сцене <textarea name="detail" rows="2" maxlength="800" placeholder="Например, пусть кто-то постучит в дверь"></textarea></label>
            <label class="pn-inline"><input type="checkbox" name="hiddenPlan"> Скрытый пинок</label>
            <small data-cost hidden>План готовится отдельным запросом к текущей модели чата.</small>
            <details data-library></details>
            <details><summary>Автопинки и спасатель сюжета</summary>
                <div class="pn-stack">
                    <div class="pn-auto">
                        <label><input type="checkbox" name="auto"> Автопинки</label>
                        <label>Раз в <input type="number" name="interval" min="1" max="50"> твоих ходов</label>
                    </div>
                    <label class="pn-inline"><input type="checkbox" name="rescue"> Предлагать пинок, если сцена повторяется</label>
                </div>
            </details>
            <div data-stories></div>
        </fieldset>
        <div class="pn-submit">
            <div class="pn-actions"><button data-next>На следующий ответ</button><button data-now>Пнуть сейчас</button></div>
            <footer><span data-status role="status"></span><button data-cancel hidden>Отменить пинок</button></footer>
        </div>
        </section>
        <section data-panel="swipes" aria-label="Свайпы" hidden>
            <label class="pn-field">Новые свайпы и реролы
                <select name="direction">
                    <option value="off">Без дополнительной режиссуры</option>
                    ${Object.entries(directions).map(([value, [name]]) => `<option value="${value}">${name}</option>`).join('')}
                </select>
            </label>
            <p>Выбери направление и сделай обычный свайп или рерол. Модель получит фрагменты прошлых вариантов и задачу изменить сам ход сцены. Исходный пинок сохранится.</p>
        </section>
        <section data-panel="datetime" aria-label="Дата и время" hidden></section>
        <section data-panel="writer" aria-label="Перо" hidden>
            <label class="pn-toggle">Быстрые кнопки над полем ввода <input type="checkbox" name="quickButtons" role="switch"></label>
            <label class="pn-toggle">Перо в волшебной палочке <input type="checkbox" name="writerInWand" role="switch"></label>
            <label class="pn-field pn-profile">Подключение для пера <select name="writerProfile"></select></label>
            <label class="pn-toggle">Пиши как я <input type="checkbox" name="writerStyle" role="switch"></label>
            <label class="pn-toggle">Три варианта за один запрос <input type="checkbox" name="writerThree" role="switch"></label>
            <label class="pn-field">Подтекст или правка для следующего ответа
                <textarea name="subtext" rows="2" placeholder="Сказать, что всё хорошо, но выдать обиду паузой"></textarea>
            </label>
            <p>Чтобы переписать фрагмент, выдели его в поле ввода и нажми перо. Остальной текст сохранится.</p>
            <label class="pn-toggle">Свой промпт вместо текста пресета <input type="checkbox" name="writerCustomPrompt" role="switch"></label>
            <label class="pn-field" data-writer-instruction>Инструкция для пера
                <textarea name="writerInstruction" rows="6"></textarea>
            </label>
        </section>`;
    document.body.append(dialog);
    field('strength').oninput = event => {
        dialog.querySelector('[data-intensity]').textContent = intensity[event.target.value - 1];
    };
    field('hiddenPlan').onchange = () => update();
    mountScenarios(dialog.querySelector('[data-library]'), settings, () => ctx().saveSettingsDebounced(), body => {
        settings().mode = 'custom';
        field('detail').value = body;
        ctx().saveSettingsDebounced();
        update('');
        field('detail').focus();
    });
    dialog.querySelector('[data-rescue]').onclick = () => {
        settings().mode = 'butterfly';
        ctx().saveSettingsDebounced();
        rescueSuggested = false;
        update();
    };
    const selectTab = name => {
        for (const tab of dialog.querySelectorAll('[data-tab]')) {
            tab.setAttribute('aria-pressed', String(tab.dataset.tab === name));
        }
        for (const panel of dialog.querySelectorAll('[data-panel]')) {
            panel.hidden = panel.dataset.panel !== name;
        }
    };
    const dtDot = dialog.querySelector('[data-dt-dot]');
    const dtQuickBtn = composer?.querySelector('[data-action="datetime"]');
    dateTime = mountDateTime(dialog.querySelector('[data-panel="datetime"]'), ctx, isActive => {
        dtDot.hidden = !isActive;
        dtQuickBtn?.classList.toggle('is-active', isActive);
    });
    const open = tabName => {
        if (tabName) selectTab(tabName);
        if (dialog.open) return;
        const select = field('writerProfile');
        const selected = settings().writerProfile ?? '';
        const profiles = ctx().extensionSettings.connectionManager?.profiles ?? [];
        select.replaceChildren(new Option('Текущее подключение SillyTavern', ''),
            ...profiles.map(profile => new Option(profile.name, profile.id)));
        if (selected && !profiles.some(profile => profile.id === selected)) {
            select.add(new Option('Сохранённый профиль недоступен', selected));
        }
        select.value = selected;
        field('writerInstruction').value = settings().writerInstruction;
        dateTime?.refresh();
        showStories();
        update();
        dialog.showModal();
    };
    entry.addEventListener('click', () => open());
    entry.addEventListener('keydown', event => {
        if (!['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        open();
    });
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    for (const button of dialog.querySelectorAll('[data-tab]')) {
        button.onclick = () => selectTab(button.dataset.tab);
    }
    dialog.querySelector('[data-next]').onclick = () => apply(false);
    dialog.querySelector('[data-now]').onclick = () => apply(true);
    dialog.querySelector('[data-cancel]').onclick = () => {
        pending = undefined;
        update('Пинок отменён.');
    };
    dialog.addEventListener('change', ({ target }) => {
        const config = settings();
        if (target.name !== 'writerProfile' && !Object.hasOwn(config, target.name)) return;
        config[target.name] = target.type === 'checkbox' ? target.checked
            : ['number', 'range'].includes(target.type) ? Math.min(+target.max, Math.max(+target.min, Math.round(Number(target.value) || 5)))
                : target.value;
        if (target.name === 'enabled' && !config.enabled) reset();
        if (target.name === 'auto') {
            turns = 0;
            userTurn = false;
        }
        ctx().saveSettingsDebounced();
        update('');
    });
    const { eventSource, event_types: events } = ctx();
    // The group regenerate command deletes the round before starting a normal group generation.
    document.addEventListener('click', event => {
        if (!event.target.closest?.('#option_regenerate')) return;
        const context = ctx();
        if (!context.groupId || !settings().enabled || active) return;
        const generation = context.chat.at(-1)?.extra?.gen_id;
        const replies = [];
        for (let i = context.chat.length - 1; i >= 0; i--) {
            const reply = context.chat[i];
            if (reply.is_user || reply.is_system || (generation && reply.extra?.gen_id !== generation)) break;
            replies.push(reply);
        }
        groupReroll = { replies, start: context.chat.length - replies.length, active: false };
    }, true);
    eventSource.on(events.GROUP_WRAPPER_STARTED, ({ type }) => {
        if (!groupReroll) return;
        if (type === 'normal' && ctx().chat.length === groupReroll.start) groupReroll.active = true;
        else groupReroll = undefined;
    });
    eventSource.on(events.GROUP_WRAPPER_FINISHED, () => { groupReroll = undefined; });
    eventSource.on(events.GENERATION_STARTED, (type, _options, dryRun) => {
        if (dryRun || !['normal', 'group_chat', 'regenerate', 'swipe'].includes(type)) return;
        appliedToReply = undefined;
        reroll = type === 'regenerate' ? ctx().chat.at(-1) : undefined;
    });
    eventSource.on(events.MESSAGE_RECEIVED, (messageId, type) => {
        if (!['normal', 'group_chat', 'regenerate'].includes(type)) return;
        const context = ctx();
        const message = context.chat[messageId];
        if (!message || message.is_user || message.is_system) return;
        if (appliedToReply && appliedToReply.chatId === context.getCurrentChatId() && appliedToReply.messageId === messageId) {
            // SillyTavern replaces message.extra when switching swipes.
            message.plot_nudge = appliedToReply.text;
            if (appliedToReply.seed) message.plot_nudge_story = appliedToReply.seed;
            appliedToReply = undefined;
        }
        if (settings().enabled && settings().rescue && type !== 'regenerate') {
            const stalled = sceneStalled(context.chat);
            if (stalled && !rescueSuggested) {
                globalThis.toastr?.info('В сцене много повторов. Открыть сюжетный пинок?', 'Спасатель сюжета', {
                    onclick: () => open('nudge'),
                });
            }
            rescueSuggested = stalled;
        }
        if (dialog.open) {
            showStories();
            update();
        }
    });
    eventSource.on(events.MESSAGE_SENT, () => {
        if (!settings().enabled || !settings().auto) return;
        turns++;
        userTurn = true;
    });
    eventSource.on(events.CHAT_CHANGED, () => {
        reset();
        field('subtext').value = '';
        dateTime?.sync();
    });
    eventSource.on(events.GENERATION_ENDED, clear);
    eventSource.on(events.GENERATION_STOPPED, clear);
}

export function activate() {
    if (document.querySelector('#extensionsMenu')) mount();
    else {
        const { eventSource, event_types } = ctx();
        eventSource.on(event_types.APP_READY, mount);
    }
}

globalThis.jQuery(activate);
