export function newsIndex(source) {
  const groups = source.groups.map(({ name, titles, date = source.date }) => ({
    name, date, titles, count: titles.length,
  }));
  return { date: source.date, groups };
}

export function newsTitle(name) {
  const segments = name.split('-');
  if (segments.length < 4) return { title: name };
  return { badge: segments.slice(0, 3).join('-'), title: segments.slice(3).join(' · ') };
}
