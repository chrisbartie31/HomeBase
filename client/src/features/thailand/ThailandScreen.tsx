import type { Owner } from '../../api/outbox'
import { ListScreen, type ListKind } from '../shopping/ListScreen'
import { Photos } from './Photos'

const thailand: ListKind = {
  list: 'thailand',
  title: 'Thailand',
  empty: 'Nothing to bring back yet. Add the first item below.',
  toGet: 'To get',
  got: 'Bought',
  clear: 'Clear bought',
  clearPath: 'clear-bought',
  clearFailed: 'Could not clear the bought items, so they are back. Check your connection and try again.',
  by: 'asked for by',
  noteHint: 'Size, colour, brand or shop',
  extra: (item) => <Photos item={item} />,
}

/** What the family would like the parents to bring back. */
export function ThailandScreen(owner: Owner) {
  return <ListScreen {...owner} kind={thailand} />
}
