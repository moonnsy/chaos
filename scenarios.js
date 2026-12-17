export function mountScenarios(panel, settings, save, use) {
    panel.innerHTML = `
        <summary>Мои сценарии</summary>
        <div class="pn-stack">
            <label class="pn-field">Категория<select data-filter></select></label>
            <label><input type="checkbox" data-favorites> Только избранные</label>
            <select data-list aria-label="Сценарий"></select>
            <div class="pn-actions">
                <button data-use>Выбрать</button>
                <button data-random>Случайный из списка</button>
            </div>
            <label class="pn-field">Название<input type="text" data-title maxlength="80"></label>
            <label class="pn-field">Категория сценария<input type="text" data-category maxlength="50"></label>
            <label class="pn-field">Что произойдёт<textarea rows="3" data-body maxlength="800"></textarea></label>
            <div class="pn-auto">
                <label><input type="checkbox" data-star> Избранное</label>
                <label>Вес <input type="number" min="1" max="100" data-weight value="1"></label>
            </div>
            <small>При розыгрыше вес 2 даёт вдвое больше шансов, чем вес 1.</small>
            <div class="pn-actions"><button data-delete>Удалить</button><button data-save>Сохранить</button></div>
        </div>`;
    const find = name => panel.querySelector(`[data-${name}]`);
    const list = find('list');
    const filter = find('filter');
    const entries = () => settings().scenarios;
    const visible = () => entries().filter(item => (!filter.value || item.category === filter.value)
        && (!find('favorites').checked || item.favorite));
    const selected = () => entries().find(item => item.id === list.value);
    function edit() {
        const item = selected();
        find('title').value = item?.title ?? '';
        find('body').value = item?.body ?? '';
        find('category').value = item?.category ?? filter.value;
        find('weight').value = item?.weight ?? 1;
        find('star').checked = item?.favorite ?? find('favorites').checked;
        find('delete').disabled = find('use').disabled = !item;
    }
    function render(id = '') {
        const category = filter.value;
        const categories = [...new Set(entries().map(item => item.category).filter(Boolean))].sort();
        filter.replaceChildren(new Option('Все категории', ''), ...categories.map(name => new Option(name, name)));
        if (categories.includes(category)) filter.value = category;
        const items = visible();
        list.replaceChildren(new Option('＋ Новый сценарий', ''),
            ...items.map(item => new Option((item.favorite ? '★ ' : '') + item.title, item.id)));
        list.value = id;
        find('random').disabled = !items.length;
        edit();
    }
    filter.onchange = find('favorites').onchange = () => render();
    list.onchange = edit;
    find('save').onclick = () => {
        const title = find('title').value.trim();
        const body = find('body').value.trim();
        if (!title || !body) return find(!title ? 'title' : 'body').focus();
        const item = selected() ?? { id: crypto.randomUUID?.() ?? String(Date.now()) };
        if (!selected()) entries().push(item);
        Object.assign(item, {
            title, body, category: find('category').value.trim(), favorite: find('star').checked,
            weight: Math.min(100, Math.max(1, Math.round(Number(find('weight').value) || 1))),
        });
        filter.value = '';
        find('favorites').checked = false;
        save();
        render(item.id);
    };
    find('delete').onclick = () => {
        const item = selected();
        if (!item || !confirm(`Удалить сценарий «${item.title}»?`)) return;
        settings().scenarios = entries().filter(entry => entry.id !== item.id);
        save();
        render();
    };
    function choose(item) {
        if (!item) return;
        use(item.body);
        panel.open = false;
    }
    find('use').onclick = () => choose(selected());
    find('random').onclick = () => {
        const items = visible();
        let roll = Math.random() * items.reduce((sum, item) => sum + item.weight, 0);
        for (const item of items) {
            roll -= item.weight;
            if (roll < 0) return choose(item);
        }
    };
    render();
}
