export interface AuthUser {
  id: string
  username: string
  fullName: string
  email: string
  role: string
  isClientScope: boolean
  permissions: string[]
  clientId?: string
  clientName?: string
  mfaEnabled?: boolean
}

export interface PermissionDef {
  key: string
  group: string
  label: string
}

export interface RoleConfig {
  id: string
  name: string
  description: string
  isSystem: boolean
  isClientScope: boolean
  permissions: string[]
  userCount?: number
}

export interface BoardStage {
  id: string
  name: string
  description: string
  colorHex: string
  sortOrder: number
  isDefaultInbox: boolean
  isClosedStage: boolean
  isWaitingClientStage: boolean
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
  followUpIntervalHours?: number
  maxAttachmentSizeMb?: number
  maxVideoSizeMb?: number
  publicBaseUrl?: string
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
  isWaitingClient?: boolean
  waitingSinceUtc?: string
  followUpStep?: number
  waitingReason?: string
  followUpBadge?: string
  isFollowUpDue?: boolean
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
  attachmentCount: number
  isArchived?: boolean
  archivedAtUtc?: string
  archivedByName?: string
  archiveReason?: string
}

export interface ProjectPic {
  name: string
  role: string
  email: string
  whatsApp: string
  isPrimary: boolean
}

export interface ClientOrg {
  id: string
  code: string
  name: string
  contactPerson: string
  contactEmail: string
  contactWhatsApp: string
  isActive: boolean
  pics?: ProjectPic[]
}
