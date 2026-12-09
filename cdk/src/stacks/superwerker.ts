import { CfnCondition, CfnParameter, Fn, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';

import { defaultCfnResource } from '../constructs/cfn';
import { GenerateEmailAddress } from '../constructs/generate-email-address';
import { BudgetStack } from './budget';
import { ControlTowerStack } from './control-tower';
import { MemberRootCredentialsRemovalStack } from './member-root-credentials-removal';
import { NotificationsStack } from './notifications';
import { PrepareStack } from './prepare';
import { RootAccessManagementStack } from './root-access-management';
import { RootmailStack } from './rootmail';
import { ServiceControlPoliciesStack } from './service-control-policies';
import { SsmDocumentPublicSharingStack } from './ssm-document-public-sharing';

export interface SuperwerkerStackProps extends StackProps {
  readonly version?: string;
}

export class SuperwerkerStack extends Stack {
  public static AUDIT_ACCOUNT = 'Audit';
  public static LOG_ARCHIVE_ACCOUNT = 'Log Archive';
  public static HOSTEDZONE_PARAM_NAME = '/superwerker/domain_name_servers';
  public static PROPAGATION_PARAM_NAME = '/superwerker/propagation_status';

  constructor(scope: Construct, id: string, props: SuperwerkerStackProps) {
    super(scope, id, props);

    Stack.of(this).templateOptions.description = 'Automated Best Practices for AWS Cloud setups - https://superwerker.cloud (qs-1rhrhoi4t)';
    Stack.of(this).templateOptions.metadata = {
      SuperwerkerVersion: props.version,
      QuickStartDocumentation: {
        EntrypointName: 'Parameters for launching Superwerker',
        Order: '1',
      },
    };

    const domain = new CfnParameter(this, 'Domain', {
      type: 'String',
      description:
        'Domain used for root mail feature. Please see https://github.com/ThomasKiljanczykDev/superwerker/blob/main/README.md#technical-faq for more information',
    });

    const subdomain = new CfnParameter(this, 'Subdomain', {
      type: 'String',
      description:
        'Subdomain used for root mail feature. Please see https://github.com/ThomasKiljanczykDev/superwerker/blob/main/README.md#technical-faq for more information',
      default: 'aws',
    });

    const notificationsMail = new CfnParameter(this, 'NotificationsMail', {
      type: 'String',
      description:
        'Mail address used for notifications. Please see https://github.com/ThomasKiljanczykDev/superwerker/blob/main/README.md#technical-faq for more information',
      default: '',
      allowedPattern: '(^$|^.*@.*\\..*$)',
    });

    const includeBudget = new CfnParameter(this, 'IncludeBudget', {
      type: 'String',
      description: 'Enable AWS Budgets alarm for monthly AWS spending',
      allowedValues: ['Yes', 'No'],
      default: 'Yes',
    });

    const includeServiceControlPolicies = new CfnParameter(this, 'IncludeServiceControlPolicies', {
      type: 'String',
      description: 'Enable service control policies in AWS organizations',
      allowedValues: ['Yes', 'No'],
      default: 'Yes',
    });

    const removeMemberRootCredentials = new CfnParameter(this, 'RemoveMemberRootCredentials', {
      type: 'String',
      description:
        'Delete root user credentials of all member accounts: password, access keys and signing certificates, MFA devices are deactivated. No keeps them. See https://github.com/ThomasKiljanczykDev/superwerker/blob/main/docs/adrs/root-access.md',
      allowedValues: ['Yes', 'No'],
      default: 'Yes',
    });

    /**
     * Core Components
     */
    const emailAudit = new GenerateEmailAddress(this, 'GeneratedAuditAWSAccountEmail', {
      domain: `${subdomain.value}.${domain.value}`,
      name: `${SuperwerkerStack.AUDIT_ACCOUNT}`,
    });

    const emailLogArchive = new GenerateEmailAddress(this, 'GeneratedLogArchiveAWSAccountEmail', {
      domain: `${subdomain.value}.${domain.value}`,
      name: `${SuperwerkerStack.LOG_ARCHIVE_ACCOUNT}`,
    });

    // Prepare
    const prepareStack = new PrepareStack(this, 'Prepare', {
      description: 'Prepares the AWS account for Superwerker.',
    });
    defaultCfnResource(prepareStack).overrideLogicalId('Prepare');

    // RootMail
    const rootMailStack = new RootmailStack(this, 'RootMail', {
      parameters: {
        Domain: domain.valueAsString,
        Subdomain: subdomain.valueAsString,
        PropagationParameterName: SuperwerkerStack.PROPAGATION_PARAM_NAME,
        HostedZoneParameterName: SuperwerkerStack.HOSTEDZONE_PARAM_NAME,
      },
    });
    defaultCfnResource(rootMailStack).overrideLogicalId('RootMail');

    // ControlTower
    const controlTowerStack = new ControlTowerStack(this, 'ControlTower', {
      parameters: {
        AuditAWSAccountEmail: emailAudit.email,
        LogArchiveAWSAccountEmail: emailLogArchive.email,
      },
      description: 'Sets up the landing zone with control tower.',
    });
    defaultCfnResource(controlTowerStack).overrideLogicalId('ControlTower');
    controlTowerStack.addDependency(prepareStack);

    // Budgets
    const budgetCondition = new CfnCondition(this, 'IncludeBudgetCondition', {
      expression: Fn.conditionEquals(includeBudget, 'Yes'),
    });
    budgetCondition.overrideLogicalId('IncludeBudget');
    const budgetStack = new BudgetStack(this, 'Budget', {});
    defaultCfnResource(budgetStack).overrideLogicalId('Budget');
    defaultCfnResource(budgetStack).cfnOptions.condition = budgetCondition;

    // Notifications
    const notificationsCondition = new CfnCondition(this, 'IncludeNotificationsCondition', {
      expression: Fn.conditionNot(Fn.conditionEquals(notificationsMail, '')),
    });
    notificationsCondition.overrideLogicalId('IncludeNotifications');
    const notificationsStack = new NotificationsStack(this, 'Notifications', {
      parameters: {
        NotificationsMail: notificationsMail.value.toString(),
      },
    });
    notificationsStack.addDependency(rootMailStack);
    defaultCfnResource(notificationsStack).overrideLogicalId('Notifications');
    defaultCfnResource(notificationsStack).cfnOptions.condition = notificationsCondition;

    // ServiceControlPolicies
    const serviceControlPoliciesCondition = new CfnCondition(this, 'IncludeServiceControlPoliciesCondition', {
      expression: Fn.conditionEquals(includeServiceControlPolicies, 'Yes'),
    });
    serviceControlPoliciesCondition.overrideLogicalId('IncludeServiceControlPolicies');
    const serviceControlPoliciesStack = new ServiceControlPoliciesStack(this, 'ServiceControlPolicies', {});
    serviceControlPoliciesStack.addDependency(controlTowerStack);
    defaultCfnResource(serviceControlPoliciesStack).overrideLogicalId('ServiceControlPolicies');
    defaultCfnResource(serviceControlPoliciesStack).cfnOptions.condition = serviceControlPoliciesCondition;

    // SsmDocumentPublicSharing
    const ssmDocumentPublicSharingStack = new SsmDocumentPublicSharingStack(this, 'SsmDocumentPublicSharing', {
      description: 'Blocks public sharing of SSM documents in all accounts and governed regions.',
    });
    ssmDocumentPublicSharingStack.addDependency(controlTowerStack);
    defaultCfnResource(ssmDocumentPublicSharingStack).overrideLogicalId('SsmDocumentPublicSharing');

    // RootAccessManagement
    const rootAccessManagementStack = new RootAccessManagementStack(this, 'RootAccessManagement', {
      description: 'Enables centralized root access management for member accounts.',
    });
    rootAccessManagementStack.addDependency(controlTowerStack);
    defaultCfnResource(rootAccessManagementStack).overrideLogicalId('RootAccessManagement');

    // MemberRootCredentialsRemoval
    const memberRootCredentialsRemovalCondition = new CfnCondition(this, 'RemoveMemberRootCredentialsCondition', {
      expression: Fn.conditionEquals(removeMemberRootCredentials, 'Yes'),
    });
    memberRootCredentialsRemovalCondition.overrideLogicalId('RemoveMemberRootCredentials');
    const memberRootCredentialsRemovalStack = new MemberRootCredentialsRemovalStack(this, 'MemberRootCredentialsRemoval', {
      description: 'Deletes root user credentials of all member accounts.',
    });
    memberRootCredentialsRemovalStack.addDependency(rootAccessManagementStack);
    defaultCfnResource(memberRootCredentialsRemovalStack).overrideLogicalId('MemberRootCredentialsRemoval');
    defaultCfnResource(memberRootCredentialsRemovalStack).cfnOptions.condition = memberRootCredentialsRemovalCondition;
  }
}
