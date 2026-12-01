package com.stelliusstudio.docs;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/** Controlled documentation tags read from source by StelliusChecker. */
@Retention(RetentionPolicy.SOURCE)
@Target(ElementType.TYPE)
public @interface StelliusTags {
    String[] value();
}
