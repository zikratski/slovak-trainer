import type { Content } from '../core/content';

/** Slovak plural: 1 pravidlo, 2–4 pravidlá, 0 and 5+ pravidiel. */
export function count(n: number, one: string, few: string, many: string): string {
  return `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;
}
export const rulesCount = (n: number) => count(n, 'pravidlo', 'pravidlá', 'pravidiel');
export const exercisesCount = (n: number) => count(n, 'úloha', 'úlohy', 'úloh');
export const daysCount = (n: number) => count(n, 'deň', 'dni', 'dní');

export const percent = (share: number) => `${Math.round(share * 100)} %`;
export const shortDate = (date: Date) => `${date.getDate()}. ${date.getMonth() + 1}.`;

export const topicTitle = (content: Content, ruleId: string): string => {
  const topicId = content.rules.get(ruleId)?.topicId ?? '';
  return content.topics.get(topicId) ?? topicId;
};
