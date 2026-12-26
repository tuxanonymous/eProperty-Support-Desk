export interface AuthUser {
  id: string
  username: string
  fullName: string
  email: string
  role: 'Admin' | 'Support' | 'Developer' | 'Client'
  clientId?: string
  clientName?: string
}

export interface BoardStage {
  id: string
  name: string
  colorHex: string
  sortOrder: number
  isDefaultInbox: boolean
  isClosedStage: boolean
}

export interface PriorityConfig {
  id: string
  name: string
  colorHex: string
  slaHours: number
  sortOrder: number
}

export interface CategoryConfig {
  id: string
  name: string
  colorHex: string
  isActive: boolean
}

export interface AssigneeOption {
  id: string
  fullName: string
  role: string
}

export interface BoardConfig {
  stages: BoardStage[]
  priorities: PriorityConfig[]
  categories: CategoryConfig[]
  assignees: AssigneeOption[]
}

export interface TicketCard {
  id: string
  ticketKey: string
  clientId: string
  clientName: string
  stageId: string
  stageName: string
  stageColor: string
  isClosed: boolean
  priorityId: string
  priorityName: string
  priorityColor: string
  categoryId?: string
  categoryName?: string
  categoryColor?: string
  assigneeId?: string
  assigneeName?: string
  title: string
  description: string
  position: number
  dueDateUtc?: string
  createdAtUtc: string
  checklistTotal: number
  checklistDone: number
  commentCount: number
}

export interface ClientOrg {
  id: string
  code: string
  name: string
  contactPerson: string
  contactEmail: string
  isActive: boolean
}
