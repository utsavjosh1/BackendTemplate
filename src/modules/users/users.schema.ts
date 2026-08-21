import { z } from 'zod'
import { publicUserSchema } from '../auth/auth.schema'

export const userIdParam = z.object({
  id: z.string().regex(/^[0-9a-f]{24}$/, 'Invalid user id'),
})

export const updateUserSchema = z
  .object({
    name: z.string().min(1).max(100).trim().optional(),
    role: z.enum(['user', 'admin']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' })
export type UpdateUserInput = z.infer<typeof updateUserSchema>

export const listUsersQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
})

export { publicUserSchema }
