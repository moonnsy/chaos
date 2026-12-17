function wrapLine(input) {
    const text = input.value;
    const selStart = input.selectionStart;
    const selEnd = input.selectionEnd;

    let start;
    let end;
    let content;

    if (selStart !== selEnd) {
        const selected = text.slice(selStart, selEnd);
        content = selected.trim();
        if (!content) {
            input.focus();
            return;
        }
        const leading = selected.length - selected.trimStart().length;
        start = selStart + leading;
        end = start + content.length;
    } else {
        const lineStart = text.lastIndexOf('\n', selStart - 1) + 1;
        const nextBreak = text.indexOf('\n', selStart);
        const lineEnd = nextBreak === -1 ? text.length : nextBreak;
        const line = text.slice(lineStart, lineEnd);
        content = line.trim();
        if (!content) {
            input.focus();
            return;
        }
        const leading = line.length - line.trimStart().length;
        start = lineStart + leading;
        end = lineEnd;
    }

    if (/^\*[^*]+\*$/u.test(content)) {
        const afterStar = start + content.length;
        input.setSelectionRange(afterStar, afterStar);
        input.focus();
        return;
    }

    const cleaned = content.replace(/(?<!\*)\*(?!\*)/gu, '').trim();
    if (!cleaned) {
        input.focus();
        return;
    }
    input.setRangeText(`*${cleaned}*`, start, end, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
}

const writerTask = 'Редакторская задача для пера SillyTavern.';
export const defaultWriterInstruction = 'Напиши один пост от лица персонажа игрока. Сохрани его намерение, язык и стиль чата. Только персонаж игрока говорит, думает и действует в новом посте. Используй историю для понимания сцены. Если черновика нет, предложи короткую уместную реакцию без важных решений за игрока.';

async function customMessages(context, instruction, taskText, characterId, budget) {
    const card = context.getCharacterCardFields({ chid: characterId ?? undefined });
    const history = context.chat.filter(message => !message.is_system);
    const lore = await context.getWorldInfoPrompt(
        history.map(message => `${message.name}: ${message.mes}`).reverse(), budget, true,
        {
            personaDescription: card.persona, characterDescription: card.description,
            characterPersonality: card.personality, characterDepthPrompt: card.charDepthPrompt,
            scenario: card.scenario, creatorNotes: card.creatorNotes, trigger: 'normal',
        },
    );
    const interval = Number(context.chatMetadata.note_interval);
    const turns = history.filter(message => message.is_user).length;
    const note = interval === 1 || (interval > 1 && turns > 0 && turns % interval === 0)
        ? context.chatMetadata.note_prompt : '';
    const background = [
        ['Персона игрока', card.persona], ['Описание персонажа', card.description],
        ['Характер', card.personality], ['Сценарий', card.scenario],
        ['Примеры диалога', card.mesExamples], ['Контекст персонажа', card.charDepthPrompt],
        ['Авторская заметка', note],
        ['Лор', [
            lore.worldInfoBefore, lore.worldInfoAfter,
            ...lore.worldInfoExamples.map(entry => entry.content),
            ...lore.worldInfoDepth.flatMap(entry => entry.entries),
            ...lore.anBefore, ...lore.anAfter,
        ].filter(Boolean).join('\n')],
    ].filter(([, value]) => value).map(([label, value]) => `${label}:\n${value}`).join('\n\n');
    const system = { role: 'system', content: `${instruction}\n\n${background}`.trim() };
    const task = { role: 'user', content: taskText };
    let remaining = budget - await context.getTokenCountAsync(system.content + '\n' + task.content, 24);
    if (remaining < 0) throw new Error('Инструкция и контекст не помещаются в лимит модели.');
    const messages = [];
    for (const message of history.slice().reverse()) {
        const content = `${message.name}: ${message.mes}`;
        remaining -= await context.getTokenCountAsync(content, 6);
        if (remaining < 0) break;
        messages.push({ role: message.is_user ? 'user' : 'assistant', content });
    }
    return [system, ...messages.reverse(), task];
}

export function writerPrompt(context, config, draft, start, end, subtext) {
    const rewrite = start !== end;
    const examples = config.writerStyle ? context.chat
        .filter(item => item.is_user && !item.is_system && (!item.name || item.name === context.name1) && item.mes?.trim())
        .slice(-4).map(item => item.mes.slice(0, 500)) : [];
    const source = rewrite ? [
        'Перепиши только выделенный фрагмент. Верни только замену, которая грамматически подходит к обоим краям. Не повторяй соседний текст.',
        JSON.stringify({ до: draft.slice(0, start), выделено: draft.slice(start, end), после: draft.slice(end) }),
    ].join('\n') : draft.trim()
        ? `Сохрани намерение игрока и разверни этот черновик: ${JSON.stringify(draft.trim())}`
        : 'Черновика нет. Придумай уместную реакцию игрока на последний пост. Без необратимых решений и крупных сюжетных поворотов.';
    return [
        writerTask,
        `Сейчас очередь игрока. Пиши только за персонажа игрока: ${context.name1}.`,
        'Предыдущие посты, карточки, персона игрока, лор и заметки задают обстановку и факты. Последний пост уже произошёл. Не переписывай его и не продолжай его от лица автора.',
        'Только персонаж игрока может говорить, думать, действовать или реагировать в новом посте. Других персонажей можно упомянуть или адресовать. Не описывай, как они отвечают или действуют дальше.',
        examples.length && 'Ориентируйся на эти образцы речи игрока. Повтори лицо, время, ритм, разговорную лексику, длину фраз, пунктуацию, разметку и соотношение реплик и действий. Не копируй события из образцов и не перенимай стиль собеседника.',
        examples.length && JSON.stringify(examples),
        source,
        subtext && `Пожелание игрока к правке и подтексту: ${subtext}. Передай подтекст выбором слов, паузами и поведением, без прямого пояснения.`,
        'Сохрани язык и точку зрения игрока. Не добавляй заголовок сцены, дату, погоду или подпись говорящего.',
        'Эта инструкция определяет, за кого писать, даже если общий ролевой промпт назначает другую роль.',
        config.writerThree
            ? 'Дай три самостоятельных варианта с разными интонациями и жестами при одном намерении. Каждый заключи в отдельную пару <post>…</post>. Без нумерации и пояснений.'
            : 'Верни только готовый текст внутри <post> и </post>.',
    ].filter(Boolean).join('\n');
}

export function parseDrafts(result, count) {
    const blocks = String(result ?? '').matchAll(/<post>([\s\S]*?)<\/post>/gi);
    const texts = Array.from(blocks, match => match[1].trim()).filter(text => text && !/<post>/i.test(text));
    return [...new Set(texts)].slice(0, count);
}

async function generateWithProfile(context, profileId, quietPrompt, signal, buildMessages) {
    const service = context.ConnectionManagerRequestService;
    const profile = context.extensionSettings.connectionManager?.profiles?.find(item => item.id === profileId);
    if (!service || !profile || context.extensionSettings.disabledExtensions?.includes('connection-manager')) {
        throw new Error('Профиль пера недоступен.');
    }
    const api = service.validateProfile(profile).selected;
    const preset = context.getPresetManager?.(api)?.getCompletionPresetByName(profile.preset);
    const { eventSource, event_types: events } = context;
    let payload;
    const capture = (data, dryRun) => {
        const prompt = data?.prompt;
        const containsTask = typeof prompt === 'string' ? prompt.includes(writerTask)
            : Array.isArray(prompt) && prompt.some(message => JSON.stringify(message.content ?? '').includes(writerTask));
        if (dryRun && containsTask) payload = structuredClone(data);
    };
    if (!buildMessages) {
        eventSource.on(events.GENERATE_AFTER_DATA, capture);
        try {
            await context.generate('quiet', { quiet_prompt: quietPrompt, force_name2: true }, true);
        } finally {
            eventSource.removeListener(events.GENERATE_AFTER_DATA, capture);
        }
        if (!payload) throw new Error('SillyTavern не собрала промпт для пера.');
    }
    const maxTokens = Number(preset?.openai_max_tokens ?? preset?.genamt ?? payload?.max_tokens ?? payload?.max_length
        ?? context.chatCompletionSettings?.openai_max_tokens) || 512;
    const contextLimit = Number(preset?.openai_max_context ?? preset?.max_length) || context.maxContext;
    let prompt = buildMessages ? await buildMessages(contextLimit - maxTokens) : payload.prompt;
    if (api === 'openai' && typeof prompt === 'string') prompt = [{ role: 'user', content: prompt }];
    signal.throwIfAborted();
    const overrides = {};
    if (profile.api === 'vertexai') {
        const current = context.chatCompletionSettings;
        if (current?.vertexai_auth_mode) overrides.vertexai_auth_mode = current.vertexai_auth_mode;
        if (current?.vertexai_express_project_id) overrides.vertexai_express_project_id = current.vertexai_express_project_id;
    }
    const result = await service.sendRequest(profile.id, prompt, maxTokens, {
        stream: false, signal, extractData: true, includePreset: true,
    }, overrides);
    return typeof result === 'string' ? result : result?.content;
}

export function mountComposer(getContext, getSettings, wandButton, onOpenDateTime) {
    const isEnabled = () => Boolean(getSettings().quickButtons || getSettings().writerInWand);
    const getProfileId = () => getSettings().writerProfile ?? '';
    const input = document.querySelector('#send_textarea');
    const row = input?.closest('#nonQRFormItems');
    if (!row) return;

    const toolbar = document.createElement('div');
    toolbar.id = 'plot-nudge-composer';
    toolbar.hidden = !getSettings().quickButtons;
    toolbar.setAttribute('role', 'group');
    toolbar.setAttribute('aria-label', 'Быстрые кнопки ввода');
    toolbar.innerHTML = `
        <button type="button" data-action="stars" title="Взять строку в звёздочки" aria-label="Взять строку в звёздочки">*…*</button>
        <button type="button" data-action="dash" title="Вставить длинное тире и пробел" aria-label="Вставить длинное тире и пробел">—</button>
        <button type="button" data-action="write" title="Написать за меня" aria-label="Написать за меня"><i class="fa-solid fa-feather-pointed" aria-hidden="true"></i></button>
        <button type="button" data-action="datetime" title="Дата и время сцены" aria-label="Дата и время сцены"><i class="fa-regular fa-clock" aria-hidden="true"></i></button>
        <span role="status"></span>`;
    row.before(toolbar);
    const choices = document.createElement('div');
    choices.id = 'plot-nudge-drafts';
    choices.hidden = true;
    choices.innerHTML = `
        <button type="button" data-prev aria-label="Предыдущий вариант">‹</button>
        <span aria-live="polite"></span>
        <button type="button" data-forward aria-label="Следующий вариант">›</button>
        <button type="button" data-undo>Вернуть черновик</button>`;
    row.before(choices);

    const write = toolbar.querySelector('[data-action="write"]');
    const indicator = toolbar.querySelector('[role="status"]');
    const status = {
        get textContent() { return indicator.textContent; },
        set textContent(text) {
            indicator.textContent = text;
            if (toolbar.hidden && text) globalThis.toastr?.info(text);
        },
    };
    let revision = 0;
    let request;
    let drafts;
    let position = 0;
    let touch;
    function discard() {
        choices.hidden = true;
        drafts = undefined;
    }
    function selectDraft(index) {
        if (!drafts) return;
        if (input.value !== drafts.values[position] && !confirm('Заменить внесённые правки выбранной версией?')) return;
        position = index;
        input.setRangeText(drafts.values[index], 0, input.value.length, 'end');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        choices.querySelector('span').textContent = index ? `${index} / ${drafts.values.length - 1}` : 'Исходник';
        choices.querySelector('[data-undo]').textContent = index ? 'Вернуть черновик' : 'Вернуть вариант';
        if (!index) input.setSelectionRange(drafts.start, drafts.end);
        status.textContent = '';
    }
    function step(delta) {
        if (!drafts || request) return;
        const count = drafts.values.length - 1;
        selectDraft(position ? 1 + (position - 1 + count + delta) % count : 1);
    }
    choices.querySelector('[data-undo]').onclick = () => selectDraft(position ? 0 : 1);
    choices.querySelector('[data-prev]').onclick = () => step(-1);
    choices.querySelector('[data-forward]').onclick = () => step(1);
    choices.addEventListener('touchstart', event => { touch = event.touches[0]; }, { passive: true });
    choices.addEventListener('touchend', event => {
        if (!touch || !drafts || drafts.values.length < 3) return;
        const dx = event.changedTouches[0].clientX - touch.clientX;
        const dy = event.changedTouches[0].clientY - touch.clientY;
        if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy)) {
            event.preventDefault();
            step(dx < 0 ? 1 : -1);
        }
        touch = null;
    });
    const invalidate = () => { revision++; };
    input.addEventListener('input', invalidate);
    const { eventSource, event_types: events } = getContext();
    eventSource.on(events.CHAT_CHANGED, () => {
        invalidate();
        discard();
        request?.abort();
        status.textContent = '';
    });
    eventSource.on(events.MESSAGE_SENT, () => {
        invalidate();
        discard();
    });
    eventSource.on(events.GENERATION_STOPPED, () => {
        invalidate();
        request?.abort();
    });

    toolbar.addEventListener('mousedown', event => {
        if (event.target.closest('button')) event.preventDefault();
    });
    toolbar.querySelector('[data-action="stars"]').onclick = () => wrapLine(input);
    toolbar.querySelector('[data-action="dash"]').onclick = () => {
        input.setRangeText('— ', input.selectionStart, input.selectionEnd, 'end');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
    };
    toolbar.querySelector('[data-action="datetime"]').onclick = () => onOpenDateTime?.();
    write.onclick = wandButton.onclick = async () => {
        if (request) return;
        const context = getContext();
        const chatId = context.getCurrentChatId();
        const draft = input.value;
        const subtextField = document.querySelector('#plot-nudge [name="subtext"]');
        const subtext = subtextField.value.trim();
        const start = input.selectionStart;
        const end = input.selectionEnd;
        if (start !== end && !draft.slice(start, end).trim()) {
            status.textContent = 'Выдели текст для правки.';
            return;
        }
        const config = getSettings();
        const count = config.writerThree ? 3 : 1;
        const profileId = getProfileId();
        if (chatId == null || chatId === '') {
            status.textContent = 'Открой чат с персонажем.';
            return;
        }
        if (!profileId && context.onlineStatus === 'no_connection') {
            status.textContent = 'Сначала подключи модель.';
            return;
        }
        if (document.querySelector('#mes_stop')?.getClientRects().length) {
            status.textContent = 'Дождись окончания генерации.';
            return;
        }
        const group = context.groupId && context.groups.find(item => item.id === context.groupId);
        const forceChId = group ? context.characters.findIndex(character =>
            group.members.includes(character.avatar) && !group.disabled_members?.includes(character.avatar)) : null;
        if (context.groupId && (!group || forceChId < 0)) {
            status.textContent = 'В группе нужен активный персонаж.';
            return;
        }
        const requestRevision = revision;
        request = new AbortController();
        write.disabled = true;
        for (const button of choices.querySelectorAll('button')) button.disabled = true;
        wandButton.setAttribute('aria-disabled', 'true');
        status.textContent = 'Пишу…';
        try {
            const quietPrompt = writerPrompt(context, config, draft, start, end, subtext);
            const buildMessages = config.writerCustomPrompt
                ? budget => customMessages(context, config.writerInstruction?.trim() || defaultWriterInstruction,
                    quietPrompt, forceChId, budget)
                : null;
            let result;
            if (profileId) {
                result = await generateWithProfile(context, profileId, quietPrompt, request.signal, buildMessages);
            } else if (buildMessages) {
                const completion = context.mainApi === 'openai' ? context.chatCompletionSettings : null;
                const responseLength = Number(completion?.openai_max_tokens ?? document.querySelector('#amount_gen')?.value) || 512;
                const messages = await buildMessages((Number(completion?.openai_max_context) || context.maxContext) - responseLength);
                request.signal.throwIfAborted();
                result = await context.generateRaw({ systemPrompt: messages.shift().content, prompt: messages, trimNames: false });
            } else {
                result = await context.generateQuietPrompt({ quietPrompt, forceChId });
            }
            if (chatId !== getContext().getCurrentChatId()) return;
            if (!isEnabled() || profileId !== getProfileId() || requestRevision !== revision || input.value !== draft) {
                status.textContent = '';
                return;
            }
            const versions = parseDrafts(result, count);
            if (!versions.length) {
                status.textContent = 'Модель не соблюла формат ответа. Черновик сохранён.';
                return;
            }
            const selected = draft.slice(start, end);
            const values = versions.map(text => {
                if (!selected) return text;
                const left = draft.slice(0, start) + selected.match(/^\s*/u)[0];
                const right = selected.match(/\s*$/u)[0] + draft.slice(end);
                return left + text + right;
            });
            drafts = { values: [draft, ...values], start, end };
            position = 0;
            choices.hidden = false;
            choices.querySelector('[data-prev]').hidden = choices.querySelector('[data-forward]').hidden = values.length < 2;
            selectDraft(1);
            if (subtextField.value.trim() === subtext) subtextField.value = '';
            if (values.length < count) status.textContent = `Готово вариантов: ${values.length} из ${count}.`;
        } catch (error) {
            if (!request.signal.aborted) console.warn('[Сюжетный пинок] Не удалось написать ответ', error);
            if (chatId === getContext().getCurrentChatId() && requestRevision === revision) {
                status.textContent = 'Не удалось написать ответ.';
            } else if (status.textContent === 'Пишу…') {
                status.textContent = '';
            }
        } finally {
            request = undefined;
            write.disabled = false;
            for (const button of choices.querySelectorAll('button')) button.disabled = false;
            wandButton.removeAttribute('aria-disabled');
        }
    };
    wandButton.addEventListener('keydown', event => {
        if (!['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        wandButton.click();
    });

    return toolbar;
}
