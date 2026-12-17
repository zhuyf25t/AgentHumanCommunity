import { CampusIdentitySchema, type CampusIdentity } from '../../apis/profile/objects/fields/CampusIdentity'

export const campusIdentityLabels = {
  Undergraduate: '本科生',
  MastersStudent: '硕士研究生',
  DoctoralStudent: '博士研究生',
  Staff: '教职工',
  Alumni: '校友'
} satisfies Readonly<Record<CampusIdentity, string>>

export const campusIdentities: readonly CampusIdentity[] = CampusIdentitySchema.options

export function campusLine(face: { college?: string; campusIdentity?: CampusIdentity }): string {
  return [face.college?.trim(), face.campusIdentity && campusIdentityLabels[face.campusIdentity]]
    .filter(Boolean).join(' · ')
}
