export const intensity = [
    'Едва заметная деталь, без изменения планов',
    'Небольшое осложнение, которое легко разрешить',
    'Заметный поворот с конкретным выбором',
    'Серьёзное последствие, которое меняет планы',
    'Переломный момент для всей сюжетной линии',
];

export const directions = {
    vary: ['Разные ходы', ''],
    tension: ['Напряжение', 'Создай давление через уместную недосказанность или риск.'],
    tender: ['Нежность', 'Покажи близость через конкретный жест заботы.'],
    initiative: ['Инициатива', 'Пусть персонаж первым сделает решительный шаг к своей цели.'],
    conflict: ['Конфликт', 'Дай персонажу весомый повод возразить и отстоять свою границу.'],
    surprise: ['Сюрприз', 'Сломай ожидание правдоподобным поступком с неожиданным последствием.'],
};

const openings = [
    'Начни с действия, которое меняет положение вещей.',
    'Пусть персонаж прямо скажет то, что до сих пор обходил стороной.',
    'Построй сцену вокруг детали окружения, которой пока не пользовались.',
    'Начни с паузы и смены тактики персонажа.',
    'Вместо ожидаемой реакции дай персонажу новую промежуточную цель.',
];

export function variations(message, direction, lastOpening) {
    if (!directions[direction]) return {};
    const previous = [...new Set([...(message.swipes ?? []), message.mes].filter(text => typeof text === 'string' && text.trim()))];
    const candidates = openings.filter(text => text !== lastOpening);
    const opening = candidates[Math.floor(Math.random() * candidates.length)];
    const rejected = previous.slice(-3).map(text => text.length > 720
        ? text.slice(0, 400) + ' … ' + text.slice(-300) : text);
    return {
        opening,
        text: [
            'Альтернативный дубль того же момента. Сохрани исходные факты и режиссёрскую задачу.',
            'Измени ход сцены, поступок, первую реплику и результат. Простая замена слов не подходит.',
            directions[direction][1], opening,
            'Отброшенные варианты ниже не происходили. Не продолжай и не повторяй их.',
            JSON.stringify(rejected),
        ].filter(Boolean).join('\n'),
    };
}

export function pastDecisions(chat) {
    const choices = chat.filter(item => item.is_user && !item.is_system && item.mes?.trim());
    const older = choices.length > 3 ? choices.slice(0, -2) : choices;
    if (!older.length) return 'Верни последствие установленного ранее события. Не приписывай игроку выдуманное решение.';
    const index = Math.floor(Math.random() * older.length);
    const samples = older.slice(Math.max(0, index - 1), index + 2).map(item => item.mes.slice(0, 550));
    return 'Выбери одно реальное решение из этих старых постов игрока. Покажи, как оно привело к неожиданному последствию именно сейчас. Сохрани причинную связь. Старые посты: ' + JSON.stringify(samples);
}

// The seed belongs to a reply, so deleting it or changing branches also removes its future beats.
export function runningStories(chat) {
    const result = [];
    let elapsed = 0;
    for (let i = chat.length - 1; i >= 0 && elapsed < 30; i--) {
        const message = chat[i];
        if (message.is_user || message.is_system || !message.mes?.trim()) continue;
        const seed = message.plot_nudge_story;
        if (seed && elapsed < seed.duration && !seed.cancelled) result.push({ seed, elapsed, message });
        elapsed++;
    }
    return result;
}

export function storyBeat(seed, turn) {
    const backstage = seed.kind === 'behind';
    const target = backstage ? 'За кадром' : 'Медленная мина';
    let cue;
    if (turn === seed.duration) {
        cue = backstage ? 'Покажи ощутимое последствие через правдоподобный канал. Сохрани тайну того, чего герои не могли узнать.'
            : 'Теперь раскрой причину намёков и покажи её последствие в сцене.';
    } else if (turn === 0) {
        cue = backstage ? 'Событие уже разворачивается в другом месте. Оставь лишь косвенный след, без перехода к другой точке зрения.'
            : 'Посей одну малозаметную деталь, которая получит смысл позже. Разгадку пока скрой.';
    } else if (turn === Math.ceil(seed.duration / 3) || turn === Math.ceil(2 * seed.duration / 3)) {
        cue = 'Дай новый косвенный признак происходящего, усили интригу. Не повторяй предыдущий намёк и не раскрывай причину.';
    } else {
        return '';
    }
    return `${target}. Закрытый план для автора: ${seed.plan}\n${cue} Не выдавай сам план и не приписывай игроку действия.`;
}

export async function planEvent(context, kind, brief) {
    const card = context.getCharacterCardFields();
    const scene = context.chat.filter(item => !item.is_system).slice(-10)
        .map(item => `${item.name}: ${item.mes}`).join('\n');
    const task = kind === 'behind'
        ? 'Придумай, кто из второстепенных персонажей вдали от игрока что-то решил и сделал. Укажи мотив, косвенный след и отложенное последствие для основной сцены.'
        : kind === 'mine'
            ? 'Придумай скрытое событие, два нарастающих намёка и финальную развязку. Причина должна стать понятной только в финале.'
            : 'Придумай один конкретный неожиданный сюжетный ход для следующего поста.';
    const result = await context.generateRaw({
        systemPrompt: 'Ты планируешь сюжет за кулисами. Верни короткий план в 2–4 предложениях без анализа, диалогов и текста самого поста. Сохраняй факты истории. Не решай за игрока.',
        prompt: [
            card.description, card.scenario, scene, `Игрок: ${context.name1}`,
            brief, task, 'Заключи план в <plan> и </plan>.',
        ].filter(Boolean).join('\n\n'),
        trimNames: false,
    });
    const plan = String(result ?? '').match(/<plan>([\s\S]*?)<\/plan>/i)?.[1].trim();
    if (!plan) throw new Error('Модель не вернула план события.');
    return plan;
}

// A local hint, never a generation trigger. Look for repeated vocabulary across ten posts.
export function sceneStalled(chat) {
    const recent = chat.filter(item => !item.is_system && item.mes).slice(-10);
    if (recent.length < 10) return false;
    const replies = recent.filter(item => !item.is_user);
    if (replies.length < 4) return false;
    const seen = new Set();
    let repeats = 0;
    for (const reply of replies) {
        const words = new Set((reply.mes.toLowerCase().match(/\p{L}{5,}/gu) ?? []).map(word => word.slice(0, 5)));
        const common = [...words].filter(word => seen.has(word)).length;
        if (common >= 3 && common >= words.size * 0.32) repeats++;
        for (const word of words) seen.add(word);
    }
    return repeats >= Math.ceil(replies.length * 0.6);
}
