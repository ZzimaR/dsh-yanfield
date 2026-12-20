/** 业务错误：带 HTTP 状态码，handle() 会原样返回给客户端 */
export class ApiError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}
