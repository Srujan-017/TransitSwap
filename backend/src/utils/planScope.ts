import { AsyncLocalStorage } from "async_hooks"

/**
 * One plan asks the database each question once. On the live site the database is far from the server (about 0.2 s a
 * question), and a plan used to repeat the same ones for every route and every profile. Answers live only as long as the plan
 * (or the comparison or Plan B check that makes several plans), so nothing is ever stale. Shared answers must not be changed.
 */
const scope = new AsyncLocalStorage<Map<string, Promise<unknown>>>()

export function withPlanScope<T>(work: () => Promise<T>): Promise<T> {
  return scope.getStore() ? work() : scope.run(new Map(), work)
}

export function oncePerPlan<T>(key: string, load: () => Promise<T>): Promise<T> {
  const answers = scope.getStore()
  if (!answers) return load()
  const known = answers.get(key)
  if (known) return known as Promise<T>
  const answer = load()
  answers.set(key, answer)
  answer.catch(() => answers.delete(key))
  return answer
}
