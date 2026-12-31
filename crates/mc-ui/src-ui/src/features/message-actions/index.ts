export {
  useSetFlags,
  useMarkAsRead,
  useMarkAsUnread,
  useToggleStar,
  useMarkMailboxRead,
  useMoveMessage,
  useDeleteMessage,
  useSelectNeighbour,
  useDeleteMessages,
  useMoveMessages,
  useArchiveMessages,
  useTrashThreads,
} from './model/useMessageMutations';
export type { BulkResult, MessageRef } from './model/useMessageMutations';
export { archivable } from './lib/archivable';
