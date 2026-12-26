import {
  ConfigProvider,
  Effect,
  Layer,
  ManagedRuntime,
  References,
} from 'effect'
import { Supabase } from './supabase'

const environment = ConfigProvider.layer(
  ConfigProvider.fromEnv({ env: process.env as Record<string, string> }),
)
const logToStderr = Layer.succeed(References.LogToStderr, true)

export const runtime = ManagedRuntime.make(
  Supabase.layer.pipe(
    Layer.provideMerge(Layer.merge(environment, logToStderr)),
  ),
)

const failFastOnMissingConfig = () => runtime.runSync(Effect.void)
failFastOnMissingConfig()
