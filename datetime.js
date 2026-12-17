const promptKey = 'plot_nudge_datetime';
const metaKey = 'plot_nudge_datetime';

const monthsNominative = [
    'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
];
const monthsGenitive = [
    'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];
const weekdaysLong = [
    'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье',
];
const weekdaysShort = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

const timePresets = [
    { label: 'Утро', icon: '🌅', hour: 8, minute: 30 },
    { label: 'День', icon: '☀️', hour: 13, minute: 0 },
    { label: 'Вечер', icon: '🌆', hour: 19, minute: 30 },
    { label: 'Ночь', icon: '🌙', hour: 23, minute: 30 },
];

const timeShifts = [
    { label: '+15м', minutes: 15 },
    { label: '+30м', minutes: 30 },
    { label: '+1ч', minutes: 60 },
    { label: '+3ч', minutes: 180 },
    { label: '+1д', minutes: 1440 },
];

function makeUtcDate(year, month, day) {
    const date = new Date(0);
    date.setUTCFullYear(year, month, day);
    return date;
}

function daysInMonth(year, month) {
    return makeUtcDate(year, month + 1, 0).getUTCDate();
}

function weekdayMondayFirst(year, month, day) {
    return (makeUtcDate(year, month, day).getUTCDay() + 6) % 7;
}

function pad2(value) {
    return String(value).padStart(2, '0');
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function partOfDay(hour) {
    if (hour >= 5 && hour < 12) return { label: 'утро', title: 'Утро', icon: '🌅' };
    if (hour >= 12 && hour < 17) return { label: 'день', title: 'День', icon: '☀️' };
    if (hour >= 17 && hour < 23) return { label: 'вечер', title: 'Вечер', icon: '🌆' };
    return { label: 'ночь', title: 'Ночь', icon: '🌙' };
}

function nowState() {
    const now = new Date();
    return {
        enabled: false,
        year: now.getFullYear(),
        month: now.getMonth(),
        day: now.getDate(),
        hour: now.getHours(),
        minute: now.getMinutes(),
        depth: 1,
    };
}

function normalizeState(raw) {
    const fallback = nowState();
    if (!raw || typeof raw !== 'object') return fallback;
    const year = Number.isFinite(Number(raw.year)) ? clamp(Math.trunc(Number(raw.year)), 1, 9999) : fallback.year;
    const month = Number.isFinite(Number(raw.month)) ? clamp(Math.trunc(Number(raw.month)), 0, 11) : fallback.month;
    const maxDay = daysInMonth(year, month);
    const day = Number.isFinite(Number(raw.day)) ? clamp(Math.trunc(Number(raw.day)), 1, maxDay) : Math.min(fallback.day, maxDay);
    const hour = Number.isFinite(Number(raw.hour)) ? clamp(Math.trunc(Number(raw.hour)), 0, 23) : fallback.hour;
    const minute = Number.isFinite(Number(raw.minute)) ? clamp(Math.trunc(Number(raw.minute)), 0, 59) : fallback.minute;
    const depth = Number.isFinite(Number(raw.depth)) ? clamp(Math.trunc(Number(raw.depth)), 0, 20) : 1;
    return {
        enabled: Boolean(raw.enabled),
        year,
        month,
        day,
        hour,
        minute,
        depth,
    };
}

export function formatPromptText(state) {
    const wd = weekdaysLong[weekdayMondayFirst(state.year, state.month, state.day)];
    const pod = partOfDay(state.hour);
    return `Текущая дата и время в сцене: ${wd}, ${state.day} ${monthsGenitive[state.month]} ${state.year}, ${pad2(state.hour)}:${pad2(state.minute)} (${pod.label}).`;
}

function formatDisplayDate(state) {
    const wd = weekdaysLong[weekdayMondayFirst(state.year, state.month, state.day)];
    const capWd = wd[0].toUpperCase() + wd.slice(1);
    return `${capWd}, ${state.day} ${monthsGenitive[state.month]} ${state.year}`;
}

export function mountDateTime(panel, getContext, onStateChange) {
    let viewYear = new Date().getFullYear();
    let viewMonth = new Date().getMonth();
    let saveTimer;

    panel.innerHTML = `
        <label class="pn-toggle">
            Включить дату и время в промпт
            <input type="checkbox" name="dt_enabled" role="switch">
        </label>
        <div class="pn-dt-body">
            <div class="pn-dt-hero" data-dt-hero>
                <div class="pn-dt-hero-main">
                    <span class="pn-dt-hero-time" data-dt-time-display>12:00</span>
                    <span class="pn-dt-hero-badge" data-dt-badge>☀️ День</span>
                </div>
                <div class="pn-dt-hero-date" data-dt-date-display></div>
                <div class="pn-dt-hero-meta">
                    <span class="pn-dt-pill" data-dt-pill>Выключено</span>
                    <button type="button" class="pn-dt-mini-btn" data-dt-now title="Выставить текущие дату и время">Сейчас</button>
                </div>
            </div>

            <div class="pn-dt-card pn-dt-calendar">
                <div class="pn-dt-cal-head">
                    <button type="button" class="pn-dt-icon-btn" data-dt-prev-month aria-label="Предыдущий месяц">‹</button>
                    <div class="pn-dt-cal-title">
                        <select name="dt_month" aria-label="Месяц">
                            ${monthsNominative.map((name, index) => `<option value="${index}">${name}</option>`).join('')}
                        </select>
                        <input type="number" name="dt_year" min="1" max="9999" aria-label="Год">
                    </div>
                    <button type="button" class="pn-dt-icon-btn" data-dt-next-month aria-label="Следующий месяц">›</button>
                </div>
                <div class="pn-dt-weekdays" aria-hidden="true">
                    ${weekdaysShort.map((day, idx) => `<span${idx >= 5 ? ' class="is-weekend"' : ''}>${day}</span>`).join('')}
                </div>
                <div class="pn-dt-days" data-dt-days role="grid" aria-label="Календарь"></div>
            </div>

            <div class="pn-dt-card pn-dt-clock">
                <div class="pn-dt-time-row">
                    <div class="pn-dt-spinner">
                        <button type="button" class="pn-dt-step" data-dt-step="hour-up" aria-label="Прибавить час">▲</button>
                        <input type="number" name="dt_hour" min="0" max="23" inputmode="numeric" aria-label="Часы">
                        <button type="button" class="pn-dt-step" data-dt-step="hour-down" aria-label="Убавить час">▼</button>
                    </div>
                    <span class="pn-dt-colon" aria-hidden="true">:</span>
                    <div class="pn-dt-spinner">
                        <button type="button" class="pn-dt-step" data-dt-step="min-up" aria-label="Прибавить 5 минут">▲</button>
                        <input type="number" name="dt_minute" min="0" max="59" inputmode="numeric" aria-label="Минуты">
                        <button type="button" class="pn-dt-step" data-dt-step="min-down" aria-label="Убавить 5 минут">▼</button>
                    </div>
                </div>
                <div class="pn-dt-slider-wrap">
                    <input type="range" name="dt_slider" min="0" max="1435" step="5" aria-label="Время суток">
                    <div class="pn-dt-slider-marks" aria-hidden="true">
                        <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:55</span>
                    </div>
                </div>
                <div class="pn-dt-chips" data-dt-presets>
                    ${timePresets.map(preset => `
                        <button type="button" class="pn-dt-chip" data-dt-preset="${preset.hour}:${preset.minute}">
                            <span>${preset.icon}</span><span>${preset.label}</span>
                        </button>`).join('')}
                </div>
                <div class="pn-dt-chips pn-dt-shifts" data-dt-shifts>
                    ${timeShifts.map(shift => `
                        <button type="button" class="pn-dt-chip pn-dt-chip-subtle" data-dt-shift="${shift.minutes}">${shift.label}</button>`).join('')}
                </div>
            </div>

            <div class="pn-dt-footer">
                <label class="pn-dt-depth" title="Глубина вставки в историю чата (IN_CHAT). 1 — сразу перед последним сообщением.">
                    <span>Глубина инжекта</span>
                    <input type="number" name="dt_depth" min="0" max="20" inputmode="numeric">
                </label>
                <span class="pn-dt-hint" data-dt-hint></span>
            </div>
        </div>
        <p class="pn-dt-empty" data-dt-empty hidden>Сначала открой чат, чтобы задать дату и время для этой сцены.</p>
    `;

    const el = selector => panel.querySelector(selector);
    const enabledInput = el('[name="dt_enabled"]');
    const body = el('.pn-dt-body');
    const emptyNotice = el('[data-dt-empty]');
    const hero = el('[data-dt-hero]');
    const timeDisplay = el('[data-dt-time-display]');
    const badgeDisplay = el('[data-dt-badge]');
    const dateDisplay = el('[data-dt-date-display]');
    const pillDisplay = el('[data-dt-pill]');
    const monthSelect = el('[name="dt_month"]');
    const yearInput = el('[name="dt_year"]');
    const daysGrid = el('[data-dt-days]');
    const hourInput = el('[name="dt_hour"]');
    const minuteInput = el('[name="dt_minute"]');
    const sliderInput = el('[name="dt_slider"]');
    const depthInput = el('[name="dt_depth"]');
    const hintDisplay = el('[data-dt-hint]');

    function hasChat() {
        const chatId = getContext().getCurrentChatId();
        return chatId != null && chatId !== '';
    }

    function readState() {
        const context = getContext();
        return normalizeState(context.chatMetadata?.[metaKey]);
    }

    function applyInjection(state) {
        const context = getContext();
        if (!hasChat() || !state.enabled) {
            context.setExtensionPrompt(promptKey, '', 1, 1, false, 0);
            return;
        }
        // SillyTavern IN_CHAT (1), configurable depth (default 1), no World Info scan, SYSTEM role (0).
        context.setExtensionPrompt(promptKey, formatPromptText(state), 1, state.depth, false, 0);
    }

    function persistState(state, immediate = false) {
        const context = getContext();
        if (!hasChat()) return;
        context.chatMetadata[metaKey] = state;
        applyInjection(state);
        clearTimeout(saveTimer);
        const save = () => context.saveMetadata?.();
        if (immediate) save();
        else saveTimer = setTimeout(save, 250);
    }

    function renderCalendar(state) {
        monthSelect.value = String(viewMonth);
        yearInput.value = String(viewYear);

        const firstOffset = weekdayMondayFirst(viewYear, viewMonth, 1);
        const currentDays = daysInMonth(viewYear, viewMonth);
        const prevMonthDate = makeUtcDate(viewYear, viewMonth, 0);
        const prevDays = prevMonthDate.getUTCDate();
        const prevYear = prevMonthDate.getUTCFullYear();
        const prevMonth = prevMonthDate.getUTCMonth();
        const nextMonthDate = makeUtcDate(viewYear, viewMonth + 1, 1);
        const nextYear = nextMonthDate.getUTCFullYear();
        const nextMonth = nextMonthDate.getUTCMonth();

        const today = new Date();
        const totalCells = Math.ceil((firstOffset + currentDays) / 7) * 7;
        const fragment = document.createDocumentFragment();

        for (let i = 0; i < totalCells; i++) {
            let cellYear = viewYear;
            let cellMonth = viewMonth;
            let cellDay;
            let outside = false;

            if (i < firstOffset) {
                cellYear = prevYear;
                cellMonth = prevMonth;
                cellDay = prevDays - firstOffset + i + 1;
                outside = true;
            } else if (i >= firstOffset + currentDays) {
                cellYear = nextYear;
                cellMonth = nextMonth;
                cellDay = i - firstOffset - currentDays + 1;
                outside = true;
            } else {
                cellDay = i - firstOffset + 1;
            }

            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'pn-dt-day';
            if (outside) button.classList.add('is-outside');
            if (i % 7 >= 5) button.classList.add('is-weekend');
            if (cellYear === state.year && cellMonth === state.month && cellDay === state.day) {
                button.classList.add('is-selected');
                button.setAttribute('aria-selected', 'true');
            }
            if (cellYear === today.getFullYear() && cellMonth === today.getMonth() && cellDay === today.getDate()) {
                button.classList.add('is-today');
            }
            button.dataset.year = String(cellYear);
            button.dataset.month = String(cellMonth);
            button.dataset.day = String(cellDay);
            button.textContent = String(cellDay);
            fragment.append(button);
        }

        daysGrid.replaceChildren(fragment);
    }

    function render(syncView = false) {
        const openChat = hasChat();
        const state = readState();
        if (syncView) {
            viewYear = state.year;
            viewMonth = state.month;
        }

        enabledInput.disabled = !openChat;
        enabledInput.checked = openChat && state.enabled;
        body.hidden = !openChat;
        emptyNotice.hidden = openChat;

        if (openChat) {
            const pod = partOfDay(state.hour);
            hero.classList.toggle('is-active', state.enabled);
            timeDisplay.textContent = `${pad2(state.hour)}:${pad2(state.minute)}`;
            badgeDisplay.textContent = `${pod.icon} ${pod.title}`;
            dateDisplay.textContent = formatDisplayDate(state);
            pillDisplay.textContent = state.enabled
                ? `В промпте · глубина ${state.depth}`
                : 'Выключено';
            pillDisplay.classList.toggle('is-active', state.enabled);

            if (document.activeElement !== hourInput) hourInput.value = pad2(state.hour);
            if (document.activeElement !== minuteInput) minuteInput.value = pad2(state.minute);
            sliderInput.value = String(Math.floor((state.hour * 60 + state.minute) / 5) * 5);
            if (document.activeElement !== depthInput) depthInput.value = String(state.depth);
            hintDisplay.textContent = state.depth === 0
                ? 'в самом конце промпта'
                : state.depth === 1
                    ? 'перед последним постом'
                    : `${state.depth} постов от конца`;

            renderCalendar(state);
        }

        onStateChange?.(openChat && state.enabled, state);
    }

    function updateState(mutator, { syncView = false, immediate = false } = {}) {
        if (!hasChat()) return;
        const next = readState();
        mutator(next);
        const normalized = normalizeState(next);
        if (syncView) {
            viewYear = normalized.year;
            viewMonth = normalized.month;
        }
        persistState(normalized, immediate);
        render(false);
    }

    function shiftMinutes(deltaMinutes) {
        updateState(state => {
            const totalMinutes = state.hour * 60 + state.minute + deltaMinutes;
            const dayDelta = Math.floor(totalMinutes / 1440);
            const wrappedMinutes = ((totalMinutes % 1440) + 1440) % 1440;
            if (dayDelta !== 0) {
                const shifted = makeUtcDate(state.year, state.month, state.day + dayDelta);
                state.year = clamp(shifted.getUTCFullYear(), 1, 9999);
                state.month = shifted.getUTCMonth();
                state.day = shifted.getUTCDate();
            }
            state.hour = Math.floor(wrappedMinutes / 60);
            state.minute = wrappedMinutes % 60;
        }, { syncView: true, immediate: true });
    }

    enabledInput.addEventListener('change', () => {
        updateState(state => { state.enabled = enabledInput.checked; }, { immediate: true });
    });

    el('[data-dt-now]').addEventListener('click', () => {
        const now = nowState();
        updateState(state => {
            state.year = now.year;
            state.month = now.month;
            state.day = now.day;
            state.hour = now.hour;
            state.minute = now.minute;
        }, { syncView: true, immediate: true });
    });

    el('[data-dt-prev-month]').addEventListener('click', () => {
        const target = makeUtcDate(viewYear, viewMonth - 1, 1);
        viewYear = clamp(target.getUTCFullYear(), 1, 9999);
        viewMonth = target.getUTCMonth();
        render(false);
    });

    el('[data-dt-next-month]').addEventListener('click', () => {
        const target = makeUtcDate(viewYear, viewMonth + 1, 1);
        viewYear = clamp(target.getUTCFullYear(), 1, 9999);
        viewMonth = target.getUTCMonth();
        render(false);
    });

    monthSelect.addEventListener('change', () => {
        viewMonth = clamp(Number(monthSelect.value) || 0, 0, 11);
        updateState(state => {
            state.year = viewYear;
            state.month = viewMonth;
            state.day = Math.min(state.day, daysInMonth(viewYear, viewMonth));
        }, { immediate: true });
    });

    yearInput.addEventListener('change', () => {
        const parsed = clamp(Math.trunc(Number(yearInput.value) || viewYear), 1, 9999);
        viewYear = parsed;
        updateState(state => {
            state.year = parsed;
            state.month = viewMonth;
            state.day = Math.min(state.day, daysInMonth(parsed, viewMonth));
        }, { immediate: true });
    });

    daysGrid.addEventListener('click', event => {
        const button = event.target.closest('.pn-dt-day');
        if (!button) return;
        const year = Number(button.dataset.year);
        const month = Number(button.dataset.month);
        const day = Number(button.dataset.day);
        updateState(state => {
            state.year = year;
            state.month = month;
            state.day = day;
        }, { syncView: true, immediate: true });
    });

    panel.addEventListener('click', event => {
        const stepBtn = event.target.closest('[data-dt-step]');
        if (stepBtn) {
            const action = stepBtn.dataset.dtStep;
            if (action === 'hour-up') shiftMinutes(60);
            else if (action === 'hour-down') shiftMinutes(-60);
            else if (action === 'min-up') shiftMinutes(5);
            else if (action === 'min-down') shiftMinutes(-5);
            return;
        }

        const presetBtn = event.target.closest('[data-dt-preset]');
        if (presetBtn) {
            const [hour, minute] = presetBtn.dataset.dtPreset.split(':').map(Number);
            updateState(state => {
                state.hour = hour;
                state.minute = minute;
            }, { immediate: true });
            return;
        }

        const shiftBtn = event.target.closest('[data-dt-shift]');
        if (shiftBtn) {
            shiftMinutes(Number(shiftBtn.dataset.dtShift));
        }
    });

    hourInput.addEventListener('change', () => {
        updateState(state => {
            state.hour = clamp(Math.trunc(Number(hourInput.value) || 0), 0, 23);
        }, { immediate: true });
        hourInput.value = pad2(readState().hour);
    });

    minuteInput.addEventListener('change', () => {
        updateState(state => {
            state.minute = clamp(Math.trunc(Number(minuteInput.value) || 0), 0, 59);
        }, { immediate: true });
        minuteInput.value = pad2(readState().minute);
    });

    sliderInput.addEventListener('input', () => {
        const total = clamp(Number(sliderInput.value) || 0, 0, 1435);
        updateState(state => {
            state.hour = Math.floor(total / 60);
            state.minute = total % 60;
        }, { immediate: false });
    });

    depthInput.addEventListener('change', () => {
        updateState(state => {
            state.depth = clamp(Math.trunc(Number(depthInput.value) || 0), 0, 20);
        }, { immediate: true });
    });

    function sync() {
        const state = readState();
        applyInjection(state);
        render(true);
    }

    sync();

    return {
        sync,
        refresh: () => render(true),
        isActive: () => hasChat() && readState().enabled,
    };
}
