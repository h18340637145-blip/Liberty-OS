export function getLocalYearMonth(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function getLocalTodayIso(date = new Date()): string {
  return `${getLocalYearMonth(date)}-${String(date.getDate()).padStart(2, '0')}`;
}
