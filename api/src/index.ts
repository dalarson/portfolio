import { app } from '@azure/functions'
import { handler } from './handler'
import { publicHandler } from './public'

app.http('publicContent', {
  route: 'public/{section}/{key?}',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: publicHandler,
})

app.http('archive', {
  route: 'archive/{resource}/{id?}',
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  authLevel: 'anonymous',
  handler,
})
