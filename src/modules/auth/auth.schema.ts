import { z } from 'zod'

export const registerSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(10).max(128),
  name: z.string().min(1).max(100).trim(),
})
export type RegisterInput = z.infer<typeof registerSchema>

export const loginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(128),
})
export type LoginInput = z.infer<typeof loginSchema>

export const refreshSchema = z.object({
  refreshToken: z.string().min(32).max(256),
})

export const logoutSchema = refreshSchema

export const tokenResponseSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number().int(),
})

export const publicUserSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  name: z.string(),
  role: z.enum(['user', 'admin']),
  createdAt: z.number().int(),
})

export const createApiKeySchema = z.object({
  name: z.string().min(1).max(100),
  environment: z.enum(['live', 'test']).default('test'),
  scopes: z.array(z.string()).max(20).default([]),
  expiresInDays: z.number().int().min(1).max(3650).optional(),
})
