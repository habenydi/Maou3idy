import { Test } from '@nestjs/testing';
import { MailerService } from '@nestjs-modules/mailer';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';

describe('NotificationController user mails', () => {
  let controller: NotificationController;
  const sendMail = jest.fn().mockResolvedValue(undefined);

  beforeEach(async () => {
    sendMail.mockClear();
    process.env.FRONTEND_URL = 'http://front.test';
    const moduleRef = await Test.createTestingModule({
      controllers: [NotificationController],
      providers: [
        NotificationService,
        { provide: MailerService, useValue: { sendMail } },
      ],
    }).compile();
    controller = moduleRef.get(NotificationController);
  });

  it('user.verify_email sends the verification mail with /verification-email?token=<token>', async () => {
    await controller.handleUserVerifyEmailEvent({
      id: 'u1',
      email: 'a@x.io',
      name: 'Ann',
      token: 'tok/en+1',
    });

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe('a@x.io');
    expect(mail.subject).toBe('Verify your email');
    expect(mail.text).toContain(
      'http://front.test/verification-email?token=tok%2Fen%2B1',
    );
    expect(mail.html).toContain('Ann');
  });

  it('user.created no longer sends a verification mail', async () => {
    await controller.handleUserCreatedEvent({
      id: 'u1',
      email: 'a@x.io',
      name: 'Ann',
    });

    expect(sendMail).not.toHaveBeenCalled();
  });

  it('user.forget_password sends the reset mail with /reset-password?token=<token>', async () => {
    await controller.handleUserForgetPasswordEvent({
      email: 'a@x.io',
      token: 'abc',
    });

    expect(sendMail.mock.calls[0][0].text).toContain(
      'http://front.test/reset-password?token=abc',
    );
  });
});
