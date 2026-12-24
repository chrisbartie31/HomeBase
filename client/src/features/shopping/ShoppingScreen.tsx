import type { Owner } from '../../api/outbox'
import { ListScreen, type ListKind } from './ListScreen'
import { useSuggestions } from './suggestions'

const shopping: ListKind = {
  list: 'shopping',
  title: 'Shopping',
  empty: 'Nothing to buy. Add the first item below.',
  toGet: 'To buy',
  got: 'In the trolley',
  clear: 'Clear trolley',
  clearPath: 'clear-trolley',
  clearFailed: 'Could not clear the trolley, so the items are back. Check your connection and try again.',
  by: 'added by',
}

export function ShoppingScreen(owner: Owner) {
  const [known, loadSuggestions] = useSuggestions()
  return <ListScreen {...owner} kind={shopping} known={known} onChanged={loadSuggestions} />
}
