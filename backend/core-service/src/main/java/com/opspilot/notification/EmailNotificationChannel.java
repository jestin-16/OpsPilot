package com.opspilot.notification;

import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationPolicy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailException;
import org.springframework.mail.MailParseException;
import org.springframework.mail.MailPreparationException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;

@Component
public class EmailNotificationChannel implements DeliveryAwareNotificationChannel {

    private final JavaMailSender mailSender;
    private final String fromAddress;

    public EmailNotificationChannel(
            @Autowired(required = false) JavaMailSender mailSender,
            @Value("${app.mail.from:alerts@opspilot.com}") String fromAddress) {
        this.mailSender = mailSender;
        this.fromAddress = fromAddress;
    }

    @Override
    public ChannelType getChannelType() {
        return ChannelType.EMAIL;
    }

    @Override
    public boolean deliver(String message, NotificationPolicy policy, Object context) throws Exception {
        if (mailSender == null) {
            throw new IllegalStateException("JavaMailSender is not available");
        }
        sendEmail(message);
        return true;
    }

    @Override
    public ChannelDeliveryResult deliverAttempt(
            NotificationDelivery delivery,
            NotificationPolicy policy,
            Object context) {
        if (mailSender == null) {
            return ChannelDeliveryResult.permanentFailure("Email transport is not configured");
        }
        try {
            sendEmail(delivery != null ? delivery.getMessage() : null);
            return ChannelDeliveryResult.ok();
        } catch (MailAuthenticationException e) {
            return ChannelDeliveryResult.permanentFailure("Email authentication failed");
        } catch (MailParseException | MailPreparationException e) {
            return ChannelDeliveryResult.permanentFailure("Email message preparation failed");
        } catch (MailException e) {
            return ChannelDeliveryResult.retryableFailure("Email transport error");
        } catch (Exception e) {
            return ChannelDeliveryHelper.classifyException("EMAIL", e);
        }
    }

    private void sendEmail(String message) {
        SimpleMailMessage mailMessage = new SimpleMailMessage();
        mailMessage.setFrom(fromAddress);
        mailMessage.setTo("admin@opspilot.local");
        mailMessage.setSubject("OpsPilot Alert Notification");
        mailMessage.setText(message);
        mailSender.send(mailMessage);
    }
}
