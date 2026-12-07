import { createContext, useContext } from 'react'
import { LATEST_RELEASE } from './releases'

export type UpdateNotesContextValue = {
  open: boolean
  hasUnread: boolean
  latestVersion: string
  openNotes: () => void
  closeNotes: () => void
}

const DEFAULT_VALUE: UpdateNotesContextValue = {
  open: false,
  hasUnread: false,
  latestVersion: LATEST_RELEASE?.version ?? '',
  openNotes: () => {},
  closeNotes: () => {},
}

export const UpdateNotesContext = createContext<UpdateNotesContextValue>(DEFAULT_VALUE)

export function useUpdateNotes(): UpdateNotesContextValue {
  return useContext(UpdateNotesContext)
}
