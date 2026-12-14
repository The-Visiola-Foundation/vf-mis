export class UserLoggedInEvent {
  constructor(
    public readonly userId: string,
    public readonly email: string,
    public readonly loginAt: Date = new Date(),
    public readonly ipAddress?: string,
    public readonly userAgent?: string
  ) { }
}
